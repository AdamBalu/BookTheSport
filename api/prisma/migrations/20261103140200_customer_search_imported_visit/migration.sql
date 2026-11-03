-- agent-stack:hand-sql (review of a4d6416a, L2). The ranked search put a match visited in the last 90 days ahead of the
-- others by its bookings alone, while the list shows the later of that and the last visit the import brought
-- (customer_profile.imported_last_visit_at). An imported customer seen last week ranked as never seen. Now the window
-- reads both, so the rank and the shown value agree. Only the `recent` CTE changes; same signature, owner and grants as
-- 20261101120000 (CREATE OR REPLACE keeps them).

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

-- The owner reads exactly the columns the function reads (20261030134620): one more.
GRANT SELECT (imported_last_visit_at) ON customer_profile TO bts_customer_search;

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
  WHERE bk.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p_order = 'rank'
    AND bk.starts_at >= p_day_start AND bk.starts_at < p_day_end
    AND bk.deleted_at IS NULL AND bk.status NOT IN ('cancelled', 'expired')
    AND NOT (bk.status = 'held' AND bk.hold_expires_at <= p_now)
    AND bk.origin <> 'imported_history'
),
-- The last visit in the window: per match for a narrow query, from the whole window for a broad one, and the one the
-- import brought, which the list shows too.
recent AS MATERIALIZED (
  SELECT v.profile_id, max(v.visited_at) AS visited_at
  FROM (
  SELECT p.id AS profile_id, p.imported_last_visit_at AS visited_at
  FROM ranked r
  JOIN customer_profile p
    ON p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.id = r.profile_id
  WHERE p_order = 'rank' AND p.imported_last_visit_at >= p_recent_from AND p.imported_last_visit_at < p_now
  UNION ALL
  SELECT bk.booker_profile_id, max(bk.starts_at)
  FROM booking bk
  WHERE bk.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND p_order = 'rank' AND (SELECT m.n <= 2000 FROM matches m)
    AND bk.booker_profile_id IN (SELECT r.profile_id FROM ranked r)
    AND bk.starts_at >= p_recent_from AND bk.starts_at < p_now
    AND bk.deleted_at IS NULL AND bk.status NOT IN ('cancelled', 'expired')
    AND NOT (bk.status = 'held' AND bk.hold_expires_at <= p_now)
  GROUP BY bk.booker_profile_id
  UNION ALL
  SELECT bk.booker_profile_id, max(bk.starts_at)
  FROM booking bk
  WHERE bk.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND p_order = 'rank' AND (SELECT m.n > 2000 FROM matches m)
    AND bk.starts_at >= p_recent_from AND bk.starts_at < p_now
    AND bk.deleted_at IS NULL AND bk.status NOT IN ('cancelled', 'expired')
    AND NOT (bk.status = 'held' AND bk.hold_expires_at <= p_now)
  GROUP BY bk.booker_profile_id
  ) v
  GROUP BY v.profile_id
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
