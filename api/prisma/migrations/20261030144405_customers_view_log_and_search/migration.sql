-- agent-stack:hand-sql (ADR-0010): the preflight, the view log's append-only grant for bts_platform, the recreated
-- app_customer_search and the narrowed imported-history merge exemption, not expressible in schema.prisma
-- (customers design §3.2, §5; T1 review). Supersedes parts of 20261030134620_customers, which stays as applied.

-- Preflight first, before anything changes: the role and the extensions the recreated search function needs.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bts_customer_search'
                 AND NOT rolsuper AND NOT rolcanlogin AND rolbypassrls) THEN
    RAISE EXCEPTION 'role bts_customer_search must exist, NOLOGIN, NOSUPERUSER and BYPASSRLS (.wiki/dev-environment.md)';
  END IF;
  -- Replacing the function needs its owner's privileges (USAGE), an ownership change SET ROLE rights (SET).
  IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
     AND NOT (pg_has_role(current_user, 'bts_customer_search', 'SET')
              AND pg_has_role(current_user, 'bts_customer_search', 'USAGE')) THEN
    RAISE EXCEPTION 'the migration role must be a member of bts_customer_search with SET and INHERIT (.wiki/dev-environment.md)';
  END IF;
  IF (SELECT count(*) FROM pg_extension WHERE extname IN ('pg_trgm', 'unaccent', 'btree_gin')) <> 3 THEN
    RAISE EXCEPTION 'the extensions pg_trgm, unaccent and btree_gin must be installed (20261030134620_customers)';
  END IF;
END $$;

-- The view log is append-only for bts_platform too (ADR draft C, as audit_log_entry): a restore never deletes its rows,
-- so they survive it. That is also why its profile and grant FKs are dropped below: an append-only tenant table has no
-- FK into a deletable one (tenancy invariants), or the restore could not delete the profiles it replaces.
REVOKE UPDATE, DELETE ON audit_personal_data_access FROM bts_platform;

-- DropForeignKey
ALTER TABLE "audit_personal_data_access" DROP CONSTRAINT "audit_personal_data_access_centre_id_customer_profile_id_fkey";

-- DropForeignKey
ALTER TABLE "audit_personal_data_access" DROP CONSTRAINT "audit_personal_data_access_centre_id_support_grant_id_fkey";

-- The search skips soft-deleted profiles, persons and memberships (T1 review), so it reads deleted_at there too.
GRANT SELECT (deleted_at) ON customer_profile TO bts_customer_search;
GRANT SELECT (deleted_at) ON customer_person TO bts_customer_search;
GRANT SELECT (deleted_at) ON pricing_group_membership TO bts_customer_search;

-- CUS-1, CUS-6 (ADR draft A): app_customer_search recreated with the same signature, owner and grants (CREATE OR REPLACE
-- keeps all three). Changes against 20261030134620_customers (T1 review):
--   search_path ends in pg_temp, so no temporary object can shadow a relation or function of the definer;
--   the LIKE fragments (name, prefix and digit tokens, the e-mail fragment) arrive raw: the function folds them first
--     and then escapes \, % and _, so a character the fold turns into a metacharacter (full-width percent or low line)
--     stays literal;
--   only a customer-number or QR hit on a merged profile resolves to its survivor; an exact phone or e-mail hit on a
--     merged profile is no hit (its contact may since belong to someone else);
--   soft-deleted profiles, persons and memberships are skipped;
--   at most 100 rows (the list's largest page, customers design §4.2), 8 when p_limit is null.
-- Everything else as before: static SQL, data parameters only, the tenant predicate on every table it reads
-- (app.centre_id unset -> no rows), and the api re-reads every returned id under RLS.
CREATE OR REPLACE FUNCTION app_customer_search(
  p_name_tokens text[], p_prefix_tokens text[], p_digits text[], p_phone_exact text, p_email_exact text,
  p_email_fragment text, p_numbers text[], p_qr text, p_group_id uuid, p_today date, p_day_start timestamptz,
  p_day_end timestamptz, p_recent_from timestamptz, p_now timestamptz, p_order text, p_limit int, p_offset int)
  RETURNS TABLE (customer_profile_id uuid, tier int, matched_by text, word_start boolean, last_visit_at timestamptz,
    total bigint)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  AS $$
WITH q AS MATERIALIZED (
  SELECT
    ARRAY(SELECT replace(replace(replace(app_search_fold(t.v), '\', '\\'), '%', '\%'), '_', '\_')
          FROM unnest(p_name_tokens) WITH ORDINALITY AS t(v, n) ORDER BY t.n) AS names,
    ARRAY(SELECT replace(replace(replace(app_search_fold(t.v), '\', '\\'), '%', '\%'), '_', '\_')
          FROM unnest(p_prefix_tokens) WITH ORDINALITY AS t(v, n) ORDER BY t.n) AS prefixes,
    -- The first prefix as a [lo, hi) range of the "C"-collated folded names (a btree range, not a LIKE: no escaping).
    app_search_fold(p_prefix_tokens[1]) AS prefix_lo,
    app_search_fold(p_prefix_tokens[1]) || chr(1114111) AS prefix_hi,
    ARRAY(SELECT replace(replace(replace(t.v, '\', '\\'), '%', '\%'), '_', '\_')
          FROM unnest(p_digits) WITH ORDINALITY AS t(v, n) ORDER BY t.n) AS digits,
    replace(replace(replace(p_email_fragment, '\', '\\'), '%', '\%'), '_', '\_') AS email_fragment,
    coalesce(cardinality(p_digits), 0) AS digit_count,
    coalesce(cardinality(p_numbers), 0) AS number_count
),
-- One driving index per query shape (each branch is gated by one-time filters); `matched` applies every criterion.
candidates AS (
  SELECT s.customer_profile_id AS profile_id, 'name' AS via
  FROM customer_person s
  WHERE s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.relation = 'self'
    AND s.deleted_at IS NULL AND p_qr IS NULL
    AND app_search_fold(s.first_name || ' ' || s.last_name) LIKE '%' || (SELECT q.names[1] FROM q) || '%'
  UNION ALL
  SELECT s.customer_profile_id, 'prefix'
  FROM customer_person s
  WHERE s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.relation = 'self'
    AND s.deleted_at IS NULL AND p_qr IS NULL AND (SELECT cardinality(q.names) FROM q) = 0
    AND ((app_search_fold(s.last_name) COLLATE "C" >= (SELECT q.prefix_lo FROM q)
          AND app_search_fold(s.last_name) COLLATE "C" < (SELECT q.prefix_hi FROM q))
      OR (app_search_fold(s.first_name) COLLATE "C" >= (SELECT q.prefix_lo FROM q)
          AND app_search_fold(s.first_name) COLLATE "C" < (SELECT q.prefix_hi FROM q)))
  UNION ALL
  SELECT p.id, 'phone'
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND p.deleted_at IS NULL AND p_qr IS NULL AND (SELECT cardinality(q.names) + cardinality(q.prefixes) FROM q) = 0
    AND p.phone_e164 LIKE '%' || (SELECT q.digits[1] FROM q) || '%'
  UNION ALL
  SELECT p.id, 'email'
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND p.deleted_at IS NULL AND p_qr IS NULL
    AND (SELECT cardinality(q.names) + cardinality(q.prefixes) + q.digit_count FROM q) = 0
    AND p.email_normalized LIKE '%' || (SELECT q.email_fragment FROM q) || '%'
  UNION ALL
  SELECT p.id, 'email_alt'
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND p.deleted_at IS NULL AND p_qr IS NULL AND p_email_fragment IS NULL
    AND (SELECT cardinality(q.names) = 1 AND cardinality(q.prefixes) = 0 AND q.digit_count = 0 FROM q)
    AND p.email_normalized LIKE '%' || (SELECT q.names[1] FROM q) || '%'
  UNION ALL
  SELECT p.id, 'all'
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND p.deleted_at IS NULL
    AND p_qr IS NULL AND p_phone_exact IS NULL AND p_email_exact IS NULL AND p_email_fragment IS NULL
    AND (SELECT cardinality(q.names) + cardinality(q.prefixes) + q.digit_count + q.number_count FROM q) = 0
),
matched AS (
  SELECT DISTINCT ON (p.id) p.id AS profile_id,
    CASE c.via WHEN 'phone' THEN 'phone' WHEN 'email' THEN 'email' WHEN 'email_alt' THEN 'email' ELSE 'name' END
      AS matched_by,
    c.via IN ('name', 'prefix')
      AND NOT EXISTS (
        SELECT 1 FROM unnest((SELECT q.names FROM q)) AS t(v)
        WHERE NOT (app_search_fold(s.first_name || ' ' || s.last_name) LIKE t.v || '%'
          OR app_search_fold(s.first_name || ' ' || s.last_name) LIKE '% ' || t.v || '%'
          OR app_search_fold(s.first_name || ' ' || s.last_name) LIKE '%-' || t.v || '%')) AS word_start
  FROM candidates c
  JOIN customer_profile p
    ON p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.id = c.profile_id
    AND p.deleted_at IS NULL
  JOIN customer_person s
    ON s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.customer_profile_id = p.id
    AND s.relation = 'self' AND s.deleted_at IS NULL
  WHERE p.merged_into_id IS NULL
    AND (c.via IN ('email_alt', 'all') OR (
      app_search_fold(s.first_name || ' ' || s.last_name) LIKE ALL (
        SELECT '%' || t.v || '%' FROM unnest((SELECT q.names FROM q)) AS t(v))
      AND NOT EXISTS (
        SELECT 1 FROM unnest((SELECT q.prefixes FROM q)) AS t(v)
        WHERE NOT (app_search_fold(s.first_name) COLLATE "C" LIKE t.v || '%'
          OR app_search_fold(s.last_name) COLLATE "C" LIKE t.v || '%'))
      AND p.phone_e164 LIKE ALL (SELECT '%' || d.v || '%' FROM unnest((SELECT q.digits FROM q)) AS d(v))
      AND (p_email_fragment IS NULL
        OR p.email_normalized LIKE '%' || (SELECT q.email_fragment FROM q) || '%')))
  ORDER BY p.id, word_start DESC, c.via = 'email_alt'
),
hits AS (
  -- A customer number or a booking's QR names the customer for good: a merged profile's resolves to its survivor.
  SELECT coalesce(p.merged_into_id, p.id) AS profile_id, 0 AS base_tier, 'customer_number' AS matched_by,
    false AS word_start
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.customer_number = ANY (p_numbers)
    AND p.deleted_at IS NULL
  UNION ALL
  -- A contact does not: an exact phone or e-mail hit counts on a live profile only.
  SELECT p.id, 0, 'phone', false
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.phone_e164 = p_phone_exact
    AND p.merged_into_id IS NULL AND p.deleted_at IS NULL
  UNION ALL
  SELECT p.id, 0, 'email', false
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.email_normalized = p_email_exact
    AND p.merged_into_id IS NULL AND p.deleted_at IS NULL
  UNION ALL
  SELECT coalesce(p.merged_into_id, p.id), 0, 'qr', false
  FROM booking b
  JOIN customer_profile p
    ON p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.id = b.booker_profile_id
    AND p.deleted_at IS NULL
  WHERE b.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND b.qr_token = p_qr
    AND b.deleted_at IS NULL
  UNION ALL
  SELECT m.profile_id, 3, m.matched_by, m.word_start FROM matched m
),
best AS (
  SELECT DISTINCT ON (h.profile_id) h.profile_id, h.base_tier, h.matched_by, h.word_start
  FROM hits h
  ORDER BY h.profile_id, h.base_tier, h.word_start DESC
),
ranked AS MATERIALIZED (
  SELECT b.profile_id, b.base_tier, b.matched_by, b.word_start,
    app_search_fold(s.last_name) COLLATE "C" AS last_key, app_search_fold(s.first_name) COLLATE "C" AS first_key
  FROM best b
  JOIN customer_profile p
    ON p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.id = b.profile_id
    AND p.merged_into_id IS NULL AND p.deleted_at IS NULL
  JOIN customer_person s
    ON s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.customer_profile_id = b.profile_id
    AND s.relation = 'self' AND s.deleted_at IS NULL
  WHERE p_group_id IS NULL OR EXISTS (
    SELECT 1 FROM pricing_group_membership m
    WHERE m.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
      AND m.customer_profile_id = b.profile_id AND m.group_id = p_group_id AND m.revoked_at IS NULL
      AND m.deleted_at IS NULL
      AND m.valid_from <= p_today AND (m.valid_until IS NULL OR m.valid_until >= p_today))
),
today AS MATERIALIZED (
  SELECT DISTINCT bk.booker_profile_id AS profile_id
  FROM booking bk
  WHERE bk.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND bk.booker_profile_id IN (SELECT r.profile_id FROM ranked r)
    AND bk.starts_at >= p_day_start AND bk.starts_at < p_day_end
    AND bk.deleted_at IS NULL AND bk.status NOT IN ('cancelled', 'expired')
    AND NOT (bk.status = 'held' AND bk.hold_expires_at <= p_now)
    AND bk.origin <> 'imported_history'
),
recent AS MATERIALIZED (
  SELECT bk.booker_profile_id AS profile_id, max(bk.starts_at) AS visited_at
  FROM booking bk
  WHERE bk.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND bk.booker_profile_id IN (SELECT r.profile_id FROM ranked r)
    AND bk.starts_at >= p_recent_from AND bk.starts_at < p_now
    AND bk.deleted_at IS NULL AND bk.status NOT IN ('cancelled', 'expired')
    AND NOT (bk.status = 'held' AND bk.hold_expires_at <= p_now)
  GROUP BY bk.booker_profile_id
),
scored AS (
  SELECT r.profile_id, r.matched_by, r.word_start, r.last_key, r.first_key, rc.visited_at,
    CASE WHEN r.base_tier = 0 THEN 0 WHEN t.profile_id IS NOT NULL THEN 1 WHEN rc.profile_id IS NOT NULL THEN 2 ELSE 3 END
      AS rank_tier
  FROM ranked r
  LEFT JOIN today t ON t.profile_id = r.profile_id
  LEFT JOIN recent rc ON rc.profile_id = r.profile_id
)
SELECT sc.profile_id, sc.rank_tier, sc.matched_by, sc.word_start, sc.visited_at, count(*) OVER ()
FROM scored sc
ORDER BY
  CASE WHEN p_order = 'name' THEN 0 ELSE sc.rank_tier END,
  CASE WHEN p_order = 'rank' AND sc.rank_tier = 2 THEN sc.visited_at END DESC NULLS LAST,
  CASE WHEN p_order = 'rank' THEN NOT sc.word_start ELSE false END,
  sc.last_key, sc.first_key, sc.profile_id
LIMIT least(coalesce(p_limit, 8), 100) OFFSET p_offset
$$;

-- ADR-0007 + merge (ADR draft B): an imported history booking stays immutable, except that a merge may re-point its
-- booker, and only to the survivor of the profile it names now (T1 review: never to any other profile). Builds on
-- 20261030134620_customers: the platform restore, the pinned search_path and the promotion guard are kept.
CREATE OR REPLACE FUNCTION booking_imported_history_guard() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public AS $$ BEGIN
  IF current_user = 'bts_platform' AND current_setting('app.platform_restore', true) IS NOT DISTINCT FROM 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF OLD.origin = 'imported_history' THEN
    IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - '{booker_profile_id,updated_at,updated_by}'::text[]
        = to_jsonb(OLD) - '{booker_profile_id,updated_at,updated_by}'::text[]
        AND NEW.booker_profile_id = (SELECT p.merged_into_id FROM customer_profile p
                                     WHERE p.centre_id = OLD.centre_id AND p.id = OLD.booker_profile_id) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'booking_imported_history_immutable: an imported history booking cannot be changed'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.origin = 'imported_history' THEN
    RAISE EXCEPTION 'booking_imported_history_immutable: a booking cannot become imported history'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;
