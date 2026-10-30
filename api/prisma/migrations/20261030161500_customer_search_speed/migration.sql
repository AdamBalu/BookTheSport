-- CUS-1, NFR-1 (customers design §5; T2; ERD Choice 61): the folded names stored on customer_person, and
-- app_customer_search recreated on them. Supersedes the search indexes of 20261030134620_customers and the function body
-- of 20261030144405_customers_view_log_and_search, which stay as applied.
--
-- Measured on PostgreSQL 17 at 50 000 customers (test/pg/customer-search-performance.e2e-spec.ts): a common token
-- ("ova", 24 000 matches) took 800–1 000 ms, a phone fragment shared by every number 850 ms. The fold is a pinned
-- function (never inlined); every matched row called it four to eight times (index recheck, word starts, prefixes, sort
-- keys), joined its profile and its person again, and probed the bookings twice; a phone fragment folded the names of
-- all 50 000 candidates before its second fragment filtered them. Reading a page's persons by profile took 280 ms: only
-- the partial customer_person_one_self covered (centre_id, customer_profile_id), which a parameterised include cannot use.

-- Preflight first, before anything changes: replacing the function needs its owner's privileges.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bts_customer_search'
                 AND NOT rolsuper AND NOT rolcanlogin AND rolbypassrls) THEN
    RAISE EXCEPTION 'role bts_customer_search must exist, NOLOGIN, NOSUPERUSER and BYPASSRLS (.wiki/dev-environment.md)';
  END IF;
  IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
     AND NOT (pg_has_role(current_user, 'bts_customer_search', 'SET')
              AND pg_has_role(current_user, 'bts_customer_search', 'USAGE')) THEN
    RAISE EXCEPTION 'the migration role must be a member of bts_customer_search with SET and INHERIT (.wiki/dev-environment.md)';
  END IF;
END $$;

-- AlterTable
ALTER TABLE "customer_person" ADD COLUMN     "search_first" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "search_last" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "search_name" TEXT NOT NULL DEFAULT '';

-- CreateIndex
CREATE INDEX "customer_person_centre_id_customer_profile_id_idx" ON "customer_person"("centre_id", "customer_profile_id");

-- agent-stack:hand-sql (ADR-0010): the trigger that keeps the folded names, their backfill, the indexes on them, the
-- grants and the recreated function, not expressible in schema.prisma.

-- The one fold stays app_search_fold; the trigger applies it to every inserted or updated person, so a write that
-- names the columns (or a restore that copies them) can never leave them stale. Derived index data, not a change of the
-- person: updated_at is left alone, here and in the backfill below.
CREATE FUNCTION customer_person_search_keys() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public AS $$ BEGIN
  NEW.search_name := app_search_fold(NEW.first_name || ' ' || NEW.last_name);
  NEW.search_first := app_search_fold(NEW.first_name);
  NEW.search_last := app_search_fold(NEW.last_name);
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION customer_person_search_keys() FROM PUBLIC;
CREATE TRIGGER customer_person_search_keys BEFORE INSERT OR UPDATE ON customer_person
  FOR EACH ROW EXECUTE FUNCTION customer_person_search_keys();

-- The backfill, per centre: the table is under FORCE RLS, so app.centre_id is set for each one; the owner role writes
-- with the policy satisfied whether or not it is a superuser.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT id FROM centre LOOP
    PERFORM set_config('app.centre_id', c.id::text, true);
    UPDATE customer_person SET first_name = first_name WHERE centre_id = c.id;
  END LOOP;
  PERFORM set_config('app.centre_id', '', true);
END $$;

-- The search indexes on the stored names (Choice 61 supersedes the expression indexes of Choice 51): one trigram index
-- over every person (the query keeps relation = 'self'; a plain-column index, so the schema declares it), and the two
-- "C"-collated prefix ranges (the last-name one also walks the list in name order, review M3). customer_profile_not_live holds the centre's few merged or deleted profiles, which a name
-- match is checked against instead of reading its profile.
DROP INDEX customer_person_search_trgm;
DROP INDEX customer_person_last_prefix;
DROP INDEX customer_person_first_prefix;
CREATE INDEX customer_person_search_trgm ON customer_person USING gin (centre_id, search_name gin_trgm_ops);
CREATE INDEX customer_person_last_prefix ON customer_person
  (centre_id, (search_last COLLATE "C"), (search_first COLLATE "C"), customer_profile_id) WHERE relation = 'self';
CREATE INDEX customer_person_first_prefix ON customer_person (centre_id, (search_first COLLATE "C"))
  WHERE relation = 'self';
CREATE INDEX customer_profile_not_live ON customer_profile (centre_id, id)
  WHERE merged_into_id IS NOT NULL OR deleted_at IS NOT NULL;

-- Exactly the columns the function reads: the stored names instead of the raw ones.
GRANT SELECT (search_name, search_first, search_last) ON customer_person TO bts_customer_search;
REVOKE SELECT (first_name, last_name) ON customer_person FROM bts_customer_search;

-- app_customer_search: same signature, owner, grants and results as 20261030144405 (CREATE OR REPLACE keeps the owner
-- and the grants). What changed, for the time per matched row:
--   the names are read from the stored columns and every per-row test is an array operator against patterns built once
--     in `q` (LIKE ALL for the name, digit and e-mail fragments; a regular expression ALL for word starts and
--     two-character prefixes): no row folds anything. Tokens are folded first and escaped after (LIKE: \ % _; the
--     regular expressions: every character but letters, digits and spaces), so a folded full-width % or _ stays literal;
--   a name match needs no profile row: liveness is an anti-join with the centre's few merged or deleted profiles, and
--     the profile is joined only when a digit or e-mail fragment must be tested on it;
--   a contact match tests every fragment on the driving row before it reads the name;
--   today's bookers come from today's bookings (a short range); the last visits per match for a narrow query, and from
--     the whole 90-day window for a broad one (more than 2 000 matches), so neither probes the bookings per match.
CREATE OR REPLACE FUNCTION app_customer_search(
  p_name_tokens text[], p_prefix_tokens text[], p_digits text[], p_phone_exact text, p_email_exact text,
  p_email_fragment text, p_numbers text[], p_qr text, p_group_id uuid, p_today date, p_day_start timestamptz,
  p_day_end timestamptz, p_recent_from timestamptz, p_now timestamptz, p_order text, p_limit int, p_offset int)
  RETURNS TABLE (customer_profile_id uuid, tier int, matched_by text, word_start boolean, last_visit_at timestamptz,
    total bigint)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  AS $$
WITH tokens AS MATERIALIZED (
  SELECT
    ARRAY(SELECT app_search_fold(t.v) FROM unnest(p_name_tokens) WITH ORDINALITY AS t(v, n) ORDER BY t.n) AS names,
    ARRAY(SELECT app_search_fold(t.v) FROM unnest(p_prefix_tokens) WITH ORDINALITY AS t(v, n) ORDER BY t.n) AS prefixes
),
q AS MATERIALIZED (
  SELECT
    -- Every name token anywhere in the folded "first last"; the driving trigram condition takes the first.
    ARRAY(SELECT '%' || replace(replace(replace(t.v, '\', '\\'), '%', '\%'), '_', '\_') || '%'
          FROM unnest(k.names) WITH ORDINALITY AS t(v, n) ORDER BY t.n) AS name_patterns,
    -- Every name token at a word start: the start, or after a space or a hyphen.
    ARRAY(SELECT '(^|[ -])' || regexp_replace(t.v, '([^[:alnum:] ])', '\\\1', 'g')
          FROM unnest(k.names) AS t(v)) AS word_patterns,
    -- Every two-character token at the start of the first or the last name (chr(1) starts both).
    ARRAY(SELECT chr(1) || regexp_replace(t.v, '([^[:alnum:] ])', '\\\1', 'g')
          FROM unnest(k.prefixes) AS t(v)) AS prefix_patterns,
    cardinality(k.names) AS name_count,
    cardinality(k.prefixes) AS prefix_count,
    -- The first prefix as a [lo, hi) range of the "C"-collated folded names (a btree range, not a LIKE: no escaping).
    k.prefixes[1] AS prefix_lo,
    k.prefixes[1] || chr(1114111) AS prefix_hi,
    ARRAY(SELECT '%' || replace(replace(replace(t.v, '\', '\\'), '%', '\%'), '_', '\_') || '%'
          FROM unnest(p_digits) WITH ORDINALITY AS t(v, n) ORDER BY t.n) AS digit_patterns,
    '%' || replace(replace(replace(p_email_fragment, '\', '\\'), '%', '\%'), '_', '\_') || '%' AS email_pattern,
    coalesce(cardinality(p_digits), 0) AS digit_count,
    coalesce(cardinality(p_numbers), 0) AS number_count
  FROM tokens k
),
-- The centre's profiles that are not live (merged or deleted): few, read once (customer_profile_not_live).
not_live AS MATERIALIZED (
  SELECT p.id
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND (p.merged_into_id IS NOT NULL OR p.deleted_at IS NOT NULL)
),
-- Name and prefix matches, from the person row alone. One driving index each (gated by one-time filters).
by_name AS MATERIALIZED (
  SELECT s.customer_profile_id AS profile_id, s.search_name, s.search_first, s.search_last
  FROM customer_person s
  WHERE s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.relation = 'self'
    AND s.deleted_at IS NULL AND p_qr IS NULL
    AND s.search_name LIKE (SELECT q.name_patterns[1] FROM q)
    -- Up to four tokens in the one index scan: the bitmaps intersect (a missing token repeats the first).
    AND s.search_name LIKE (SELECT coalesce(q.name_patterns[2], q.name_patterns[1]) FROM q)
    AND s.search_name LIKE (SELECT coalesce(q.name_patterns[3], q.name_patterns[1]) FROM q)
    AND s.search_name LIKE (SELECT coalesce(q.name_patterns[4], q.name_patterns[1]) FROM q)
  UNION ALL
  SELECT s.customer_profile_id, s.search_name, s.search_first, s.search_last
  FROM customer_person s
  WHERE s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.relation = 'self'
    AND s.deleted_at IS NULL AND p_qr IS NULL AND (SELECT q.name_count FROM q) = 0
    AND ((s.search_last COLLATE "C" >= (SELECT q.prefix_lo FROM q)
          AND s.search_last COLLATE "C" < (SELECT q.prefix_hi FROM q))
      OR (s.search_first COLLATE "C" >= (SELECT q.prefix_lo FROM q)
          AND s.search_first COLLATE "C" < (SELECT q.prefix_hi FROM q)))
),
name_ok AS (
  SELECT n.profile_id, n.search_first, n.search_last,
    n.search_name ~ ALL ((SELECT q.word_patterns FROM q)::text[]) AS word_start
  FROM by_name n
  WHERE n.search_name LIKE ALL ((SELECT q.name_patterns FROM q)::text[])
    AND (chr(1) || n.search_first || chr(1) || n.search_last) ~ ALL ((SELECT q.prefix_patterns FROM q)::text[])
    AND NOT EXISTS (SELECT 1 FROM not_live d WHERE d.id = n.profile_id)
),
-- Every match with how it matched, its word start and its sort keys.
matched AS (
  -- Name tokens only.
  SELECT n.profile_id, 'name' AS matched_by, n.word_start, n.search_last AS last_key, n.search_first AS first_key
  FROM name_ok n
  WHERE (SELECT q.digit_count = 0 FROM q) AND p_email_fragment IS NULL
  UNION ALL
  -- Name tokens with digit or e-mail fragments: those are tested on the profile.
  SELECT n.profile_id, 'name', n.word_start, n.search_last, n.search_first
  FROM name_ok n
  JOIN customer_profile p
    ON p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.id = n.profile_id
  WHERE ((SELECT q.digit_count > 0 FROM q) OR p_email_fragment IS NOT NULL)
    AND p.phone_e164 LIKE ALL ((SELECT q.digit_patterns FROM q)::text[])
    AND (p_email_fragment IS NULL OR p.email_normalized LIKE (SELECT q.email_pattern FROM q))
  UNION ALL
  -- Phone fragments without a name token: every fragment on the driving row, then the name.
  SELECT p.id, 'phone', false, s.search_last, s.search_first
  FROM customer_profile p
  JOIN customer_person s
    ON s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.customer_profile_id = p.id
    AND s.relation = 'self' AND s.deleted_at IS NULL
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND p.merged_into_id IS NULL AND p.deleted_at IS NULL
    AND p_qr IS NULL AND (SELECT q.name_count + q.prefix_count FROM q) = 0
    AND p.phone_e164 LIKE (SELECT q.digit_patterns[1] FROM q)
    AND p.phone_e164 LIKE (SELECT coalesce(q.digit_patterns[2], q.digit_patterns[1]) FROM q)
    AND p.phone_e164 LIKE (SELECT coalesce(q.digit_patterns[3], q.digit_patterns[1]) FROM q)
    AND p.phone_e164 LIKE (SELECT coalesce(q.digit_patterns[4], q.digit_patterns[1]) FROM q)
    AND p.phone_e164 LIKE ALL ((SELECT q.digit_patterns FROM q)::text[])
    AND (p_email_fragment IS NULL OR p.email_normalized LIKE (SELECT q.email_pattern FROM q))
  UNION ALL
  -- An e-mail fragment alone.
  SELECT p.id, 'email', false, s.search_last, s.search_first
  FROM customer_profile p
  JOIN customer_person s
    ON s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.customer_profile_id = p.id
    AND s.relation = 'self' AND s.deleted_at IS NULL
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND p.merged_into_id IS NULL AND p.deleted_at IS NULL
    AND p_qr IS NULL AND (SELECT q.name_count + q.prefix_count + q.digit_count FROM q) = 0
    AND p.email_normalized LIKE (SELECT q.email_pattern FROM q)
  UNION ALL
  -- A lone name token also as an e-mail fragment ("jana.n").
  SELECT p.id, 'email', false, s.search_last, s.search_first
  FROM customer_profile p
  JOIN customer_person s
    ON s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.customer_profile_id = p.id
    AND s.relation = 'self' AND s.deleted_at IS NULL
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND p.merged_into_id IS NULL AND p.deleted_at IS NULL
    AND p_qr IS NULL AND p_email_fragment IS NULL
    AND (SELECT q.name_count = 1 AND q.prefix_count = 0 AND q.digit_count = 0 FROM q)
    AND p.email_normalized LIKE (SELECT q.name_patterns[1] FROM q)
  UNION ALL
  -- No criterion at all: every live profile (the api's list has its own query; kept for the function's contract).
  SELECT p.id, 'name', false, s.search_last, s.search_first
  FROM customer_profile p
  JOIN customer_person s
    ON s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.customer_profile_id = p.id
    AND s.relation = 'self' AND s.deleted_at IS NULL
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND p.merged_into_id IS NULL AND p.deleted_at IS NULL
    AND p_qr IS NULL AND p_phone_exact IS NULL AND p_email_exact IS NULL AND p_email_fragment IS NULL
    AND (SELECT q.name_count + q.prefix_count + q.digit_count + q.number_count FROM q) = 0
),
-- A customer number or a booking's QR names the customer for good: a merged profile's resolves to its survivor. A
-- contact does not: an exact phone or e-mail hit counts on a live profile only.
identified AS (
  SELECT coalesce(p.merged_into_id, p.id) AS profile_id, 'customer_number' AS matched_by
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.customer_number = ANY (p_numbers)
    AND p.deleted_at IS NULL
  UNION ALL
  SELECT p.id, 'phone'
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.phone_e164 = p_phone_exact
    AND p.merged_into_id IS NULL AND p.deleted_at IS NULL
  UNION ALL
  SELECT p.id, 'email'
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.email_normalized = p_email_exact
    AND p.merged_into_id IS NULL AND p.deleted_at IS NULL
  UNION ALL
  SELECT coalesce(p.merged_into_id, p.id), 'qr'
  FROM booking b
  JOIN customer_profile p
    ON p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.id = b.booker_profile_id
    AND p.deleted_at IS NULL
  WHERE b.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND b.qr_token = p_qr
    AND b.deleted_at IS NULL
),
-- The identifier hits' survivors re-checked live, with their names (few rows).
exact AS (
  SELECT i.profile_id, i.matched_by, s.search_last AS last_key, s.search_first AS first_key
  FROM identified i
  JOIN customer_profile p
    ON p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.id = i.profile_id
    AND p.merged_into_id IS NULL AND p.deleted_at IS NULL
  JOIN customer_person s
    ON s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.customer_profile_id = p.id
    AND s.relation = 'self' AND s.deleted_at IS NULL
),
ranked AS MATERIALIZED (
  SELECT DISTINCT ON (h.profile_id) h.profile_id, h.base_tier, h.matched_by, h.word_start,
    h.last_key COLLATE "C" AS last_key, h.first_key COLLATE "C" AS first_key
  FROM (
    SELECT e.profile_id, 0 AS base_tier, e.matched_by, false AS word_start, e.last_key, e.first_key FROM exact e
    UNION ALL
    SELECT m.profile_id, 3, m.matched_by, m.word_start, m.last_key, m.first_key FROM matched m
  ) h
  WHERE p_group_id IS NULL OR EXISTS (
    SELECT 1 FROM pricing_group_membership m
    WHERE m.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
      AND m.customer_profile_id = h.profile_id AND m.group_id = p_group_id AND m.revoked_at IS NULL
      AND m.deleted_at IS NULL
      AND m.valid_from <= p_today AND (m.valid_until IS NULL OR m.valid_until >= p_today))
  -- An identifier first, then a name hit before its e-mail twin (a lone token matches both).
  ORDER BY h.profile_id, h.base_tier, h.word_start DESC, h.matched_by = 'email'
),
matches AS MATERIALIZED (
  SELECT count(*) AS n FROM ranked
),
-- Today's active native bookings: a short range of booking_centre_starts, whoever the matches are.
today AS MATERIALIZED (
  SELECT DISTINCT bk.booker_profile_id AS profile_id
  FROM booking bk
  WHERE bk.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND bk.starts_at >= p_day_start AND bk.starts_at < p_day_end
    AND bk.deleted_at IS NULL AND bk.status NOT IN ('cancelled', 'expired')
    AND NOT (bk.status = 'held' AND bk.hold_expires_at <= p_now)
    AND bk.origin <> 'imported_history'
),
-- The last visit in the window: per match for a narrow query, from the whole window for a broad one.
recent AS MATERIALIZED (
  SELECT bk.booker_profile_id AS profile_id, max(bk.starts_at) AS visited_at
  FROM booking bk
  WHERE bk.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND (SELECT m.n <= 2000 FROM matches m)
    AND bk.booker_profile_id IN (SELECT r.profile_id FROM ranked r)
    AND bk.starts_at >= p_recent_from AND bk.starts_at < p_now
    AND bk.deleted_at IS NULL AND bk.status NOT IN ('cancelled', 'expired')
    AND NOT (bk.status = 'held' AND bk.hold_expires_at <= p_now)
  GROUP BY bk.booker_profile_id
  UNION ALL
  SELECT bk.booker_profile_id, max(bk.starts_at)
  FROM booking bk
  WHERE bk.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND (SELECT m.n > 2000 FROM matches m)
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
SELECT sc.profile_id, sc.rank_tier, sc.matched_by, sc.word_start, sc.visited_at, (SELECT m.n FROM matches m)
FROM scored sc
ORDER BY
  CASE WHEN p_order = 'name' THEN 0 ELSE sc.rank_tier END,
  CASE WHEN p_order = 'rank' AND sc.rank_tier = 2 THEN sc.visited_at END DESC NULLS LAST,
  CASE WHEN p_order = 'rank' THEN NOT sc.word_start ELSE false END,
  sc.last_key, sc.first_key, sc.profile_id
LIMIT least(coalesce(p_limit, 8), 100) OFFSET p_offset
$$;
