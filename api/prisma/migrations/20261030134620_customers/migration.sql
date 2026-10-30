-- CreateEnum
CREATE TYPE "data_access_kind" AS ENUM ('card_view', 'hover_view', 'export', 'document_download', 'support_view');

-- DropIndex
DROP INDEX "customer_profile_centre_id_email_normalized_key";

-- AlterTable
ALTER TABLE "customer_profile" ADD COLUMN     "block_reason" TEXT,
ADD COLUMN     "blocked_at" TIMESTAMPTZ(3),
ADD COLUMN     "blocked_by_staff_id" UUID,
ADD COLUMN     "merged_at" TIMESTAMPTZ(3),
ADD COLUMN     "merged_into_id" UUID;

-- AlterTable
ALTER TABLE "pricing_group_membership" ADD COLUMN     "granted_by_staff_id" UUID;

-- CreateTable
CREATE TABLE "customer_note" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "customer_profile_id" UUID NOT NULL,
    "author_staff_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "customer_note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_duplicate_dismissal" (
    "id" SERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "profile_a_id" UUID NOT NULL,
    "profile_b_id" UUID NOT NULL,
    "dismissed_by_staff_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "customer_duplicate_dismissal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_personal_data_access" (
    "id" BIGSERIAL NOT NULL,
    "centre_id" UUID NOT NULL,
    "actor_account_id" UUID,
    "customer_profile_id" UUID NOT NULL,
    "support_grant_id" UUID,
    "kind" "data_access_kind" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "audit_personal_data_access_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "centre_support_grant" (
    "id" UUID NOT NULL,
    "centre_id" UUID NOT NULL,
    "grantee_account_id" UUID,
    "reason" TEXT NOT NULL,
    "approved_at" TIMESTAMPTZ(3),
    "valid_until" TIMESTAMPTZ(3),
    "granted_by_staff_id" UUID,
    "declined_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "updated_by" TEXT,

    CONSTRAINT "centre_support_grant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_note_centre_id_customer_profile_id_created_at_idx" ON "customer_note"("centre_id", "customer_profile_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "customer_note_centre_id_id_key" ON "customer_note"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_duplicate_dismissal_centre_id_id_key" ON "customer_duplicate_dismissal"("centre_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_duplicate_dismissal_centre_id_profile_a_id_profile_key" ON "customer_duplicate_dismissal"("centre_id", "profile_a_id", "profile_b_id");

-- CreateIndex
CREATE INDEX "audit_personal_data_access_centre_id_customer_profile_id_cr_idx" ON "audit_personal_data_access"("centre_id", "customer_profile_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_personal_data_access_centre_id_actor_account_id_custo_idx" ON "audit_personal_data_access"("centre_id", "actor_account_id", "customer_profile_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "audit_personal_data_access_centre_id_id_key" ON "audit_personal_data_access"("centre_id", "id");

-- CreateIndex
CREATE INDEX "centre_support_grant_centre_id_grantee_account_id_idx" ON "centre_support_grant"("centre_id", "grantee_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "centre_support_grant_centre_id_id_key" ON "centre_support_grant"("centre_id", "id");

-- CreateIndex
CREATE INDEX "customer_profile_centre_id_merged_into_id_idx" ON "customer_profile"("centre_id", "merged_into_id");

-- AddForeignKey
ALTER TABLE "customer_profile" ADD CONSTRAINT "customer_profile_centre_id_merged_into_id_fkey" FOREIGN KEY ("centre_id", "merged_into_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_profile" ADD CONSTRAINT "customer_profile_centre_id_blocked_by_staff_id_fkey" FOREIGN KEY ("centre_id", "blocked_by_staff_id") REFERENCES "identity_staff_member"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_note" ADD CONSTRAINT "customer_note_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_note" ADD CONSTRAINT "customer_note_centre_id_customer_profile_id_fkey" FOREIGN KEY ("centre_id", "customer_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_note" ADD CONSTRAINT "customer_note_centre_id_author_staff_id_fkey" FOREIGN KEY ("centre_id", "author_staff_id") REFERENCES "identity_staff_member"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_duplicate_dismissal" ADD CONSTRAINT "customer_duplicate_dismissal_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_duplicate_dismissal" ADD CONSTRAINT "customer_duplicate_dismissal_centre_id_profile_a_id_fkey" FOREIGN KEY ("centre_id", "profile_a_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_duplicate_dismissal" ADD CONSTRAINT "customer_duplicate_dismissal_centre_id_profile_b_id_fkey" FOREIGN KEY ("centre_id", "profile_b_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_duplicate_dismissal" ADD CONSTRAINT "customer_duplicate_dismissal_centre_id_dismissed_by_staff__fkey" FOREIGN KEY ("centre_id", "dismissed_by_staff_id") REFERENCES "identity_staff_member"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_personal_data_access" ADD CONSTRAINT "audit_personal_data_access_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_personal_data_access" ADD CONSTRAINT "audit_personal_data_access_actor_account_id_fkey" FOREIGN KEY ("actor_account_id") REFERENCES "identity_user_account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_personal_data_access" ADD CONSTRAINT "audit_personal_data_access_centre_id_customer_profile_id_fkey" FOREIGN KEY ("centre_id", "customer_profile_id") REFERENCES "customer_profile"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_personal_data_access" ADD CONSTRAINT "audit_personal_data_access_centre_id_support_grant_id_fkey" FOREIGN KEY ("centre_id", "support_grant_id") REFERENCES "centre_support_grant"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "centre_support_grant" ADD CONSTRAINT "centre_support_grant_centre_id_fkey" FOREIGN KEY ("centre_id") REFERENCES "centre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "centre_support_grant" ADD CONSTRAINT "centre_support_grant_grantee_account_id_fkey" FOREIGN KEY ("grantee_account_id") REFERENCES "identity_user_account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "centre_support_grant" ADD CONSTRAINT "centre_support_grant_centre_id_granted_by_staff_id_fkey" FOREIGN KEY ("centre_id", "granted_by_staff_id") REFERENCES "identity_staff_member"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_group_membership" ADD CONSTRAINT "pricing_group_membership_centre_id_granted_by_staff_id_fkey" FOREIGN KEY ("centre_id", "granted_by_staff_id") REFERENCES "identity_staff_member"("centre_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- agent-stack:hand-sql (ADR-0010): RLS, extensions, the search fold and its indexes, the live e-mail partial unique,
-- CHECKs, the append-only grant, the search function and its owner role, and the imported-history merge exemption,
-- not expressible in schema.prisma (customers design §3.2, §5).
SELECT app_enable_tenant_rls('customer_note');
SELECT app_enable_tenant_rls('audit_personal_data_access');
SELECT app_enable_tenant_rls('centre_support_grant');
SELECT app_enable_tenant_rls('customer_duplicate_dismissal');

-- Trusted extensions: the migration owner installs them (production: the hosting checklist).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS btree_gin;

-- The one fold of names (and query tokens) for the indexes and the search alike: diacritics and case ignored. The
-- two-argument unaccent with a fixed dictionary is what makes IMMUTABLE true.
CREATE FUNCTION app_search_fold(text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  SET search_path = pg_catalog, public
  AS $$ SELECT lower(public.unaccent('public.unaccent'::regdictionary, $1)) $$;

-- Tenant-scoped search indexes: btree_gin puts centre_id into each trigram index, so a centre's search never scans
-- another centre's rows (ERD Choice 51).
CREATE INDEX customer_person_search_trgm ON customer_person
  USING gin (centre_id, app_search_fold(first_name || ' ' || last_name) gin_trgm_ops) WHERE relation = 'self';
CREATE INDEX customer_person_last_prefix ON customer_person
  (centre_id, (app_search_fold(last_name) COLLATE "C"), (app_search_fold(first_name) COLLATE "C"))
  WHERE relation = 'self';
CREATE INDEX customer_person_first_prefix ON customer_person (centre_id, (app_search_fold(first_name) COLLATE "C"))
  WHERE relation = 'self';
CREATE INDEX customer_profile_phone_trgm ON customer_profile USING gin (centre_id, phone_e164 gin_trgm_ops);
CREATE INDEX customer_profile_email_trgm ON customer_profile USING gin (centre_id, email_normalized gin_trgm_ops);
CREATE INDEX booking_centre_starts ON booking (centre_id, starts_at);

-- E-mail is unique among live (unmerged) profiles only (ERD Choice 55): a merged duplicate keeps its row as evidence.
-- Replaces customer_profile_centre_id_email_normalized_key (dropped above); GDPR supersedes it with its own condition.
CREATE UNIQUE INDEX customer_profile_email_live ON customer_profile (centre_id, email_normalized)
  WHERE merged_into_id IS NULL;

ALTER TABLE customer_profile ADD CONSTRAINT customer_profile_block CHECK (
  (blocked_at IS NULL AND block_reason IS NULL AND blocked_by_staff_id IS NULL)
  OR (blocked_at IS NOT NULL AND blocked_by_staff_id IS NOT NULL AND char_length(block_reason) BETWEEN 1 AND 200));
ALTER TABLE customer_profile ADD CONSTRAINT customer_profile_merge CHECK (
  merged_into_id <> id
  AND (merged_into_id IS NULL) = (merged_at IS NULL)
  AND (merged_into_id IS NULL OR user_account_id IS NULL));                  -- an account profile is never merged away
ALTER TABLE customer_note ADD CONSTRAINT customer_note_text CHECK (char_length(text) BETWEEN 1 AND 500);
ALTER TABLE centre_support_grant ADD CONSTRAINT centre_support_grant_shape CHECK (
  char_length(reason) BETWEEN 10 AND 300
  AND (approved_at IS NULL) = (valid_until IS NULL)
  AND (valid_until IS NULL OR valid_until <= approved_at + interval '72 hours')
  AND NOT (approved_at IS NOT NULL AND declined_at IS NOT NULL));
ALTER TABLE customer_duplicate_dismissal ADD CONSTRAINT customer_duplicate_dismissal_order
  CHECK (profile_a_id < profile_b_id);

REVOKE UPDATE, DELETE ON audit_personal_data_access FROM bts_app;        -- append-only personal-data views (ADR draft C)

-- bts_customer_search is provisioned outside migrations, like bts_identity_writer (dev: docker/postgres/init/01-roles.sql;
-- tests: test/pglite-db.ts, test/config/pg-global-setup.ts): BYPASSRLS needs a superuser.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bts_customer_search') THEN
    RAISE EXCEPTION 'role bts_customer_search must be provisioned first (.wiki/dev-environment.md)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bts_customer_search'
                 AND NOT rolsuper AND NOT rolcanlogin AND rolbypassrls) THEN
    RAISE EXCEPTION 'role bts_customer_search must be NOLOGIN, NOSUPERUSER and BYPASSRLS';
  END IF;
  -- ALTER ... OWNER TO needs membership of the new owner unless the migrating role is a superuser.
  IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
     AND NOT pg_has_role(current_user, 'bts_customer_search', 'MEMBER') THEN
    RAISE EXCEPTION 'the migration role must be a member of bts_customer_search (.wiki/dev-environment.md)';
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO bts_customer_search;
-- Exactly the columns app_customer_search reads, and nothing else.
GRANT SELECT (id, centre_id, merged_into_id, customer_number, email_normalized, phone_e164) ON customer_profile
  TO bts_customer_search;
GRANT SELECT (centre_id, customer_profile_id, relation, first_name, last_name) ON customer_person TO bts_customer_search;
GRANT SELECT (centre_id, booker_profile_id, starts_at, status, origin, hold_expires_at, qr_token, deleted_at) ON booking
  TO bts_customer_search;
GRANT SELECT (centre_id, customer_profile_id, group_id, valid_from, valid_until, revoked_at) ON pricing_group_membership
  TO bts_customer_search;
GRANT EXECUTE ON FUNCTION app_search_fold(text) TO bts_customer_search;

-- CUS-1, CUS-6 (ADR draft A): the customer search. Forced RLS keeps non-leakproof LIKE out of index conditions, so the
-- match runs here, as the BYPASSRLS bts_customer_search, and applies the tenant predicate itself on every table it reads:
-- app.centre_id unset -> no rows (fail closed). Static SQL, data parameters only; the api re-reads every returned id under
-- RLS. Parameters (the service classifies and LIKE-escapes the query; name and prefix tokens are folded here):
--   p_name_tokens    tokens of >= 3 characters, each anywhere in the folded "first last" (AND);
--   p_prefix_tokens  2-character tokens, each a prefix of the folded first or last name (AND);
--   p_digits         phone fragments, each anywhere in phone_e164 (AND); p_email_fragment anywhere in the e-mail (AND);
--                    a query of exactly one name token (nothing else) also matches it as an e-mail fragment;
--   p_phone_exact, p_email_exact, p_numbers (customer numbers), p_qr (a booking token, nothing else is tried): exact
--                    identifiers, tier 0; a hit on a merged profile resolves to its survivor;
--   no criterion at all lists every live profile (the customer list without a query);
--   p_group_id       members valid on p_today (null = no filter);
--   p_day_start, p_day_end the centre's today (tier 1); p_recent_from, p_now the visit window (tier 2);
--   p_order          'rank' (tier, recency in tier 2, word start, name) or 'name' (folded last, first name, id).
-- Active booking: not cancelled or expired, not a stale hold, not deleted; today's tier counts native and imported
-- bookings, the visit window imported history too (customer-booking design §2.1, customers design §2.2).
CREATE FUNCTION app_customer_search(
  p_name_tokens text[], p_prefix_tokens text[], p_digits text[], p_phone_exact text, p_email_exact text,
  p_email_fragment text, p_numbers text[], p_qr text, p_group_id uuid, p_today date, p_day_start timestamptz,
  p_day_end timestamptz, p_recent_from timestamptz, p_now timestamptz, p_order text, p_limit int, p_offset int)
  RETURNS TABLE (customer_profile_id uuid, tier int, matched_by text, word_start boolean, last_visit_at timestamptz,
    total bigint)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  AS $$
WITH q AS MATERIALIZED (
  SELECT
    ARRAY(SELECT app_search_fold(t.v) FROM unnest(p_name_tokens) WITH ORDINALITY AS t(v, n) ORDER BY t.n) AS names,
    ARRAY(SELECT app_search_fold(t.v) FROM unnest(p_prefix_tokens) WITH ORDINALITY AS t(v, n) ORDER BY t.n) AS prefixes,
    -- The first prefix unescaped, as a [lo, hi) range of the "C"-collated folded names (a btree range, not a LIKE).
    app_search_fold(regexp_replace(p_prefix_tokens[1], '\\(.)', '\1', 'g')) AS prefix_lo,
    app_search_fold(regexp_replace(p_prefix_tokens[1], '\\(.)', '\1', 'g')) || chr(1114111) AS prefix_hi,
    coalesce(cardinality(p_digits), 0) AS digit_count,
    coalesce(cardinality(p_numbers), 0) AS number_count
),
-- One driving index per query shape (each branch is gated by one-time filters); `matched` applies every criterion.
candidates AS (
  SELECT s.customer_profile_id AS profile_id, 'name' AS via
  FROM customer_person s
  WHERE s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.relation = 'self'
    AND p_qr IS NULL
    AND app_search_fold(s.first_name || ' ' || s.last_name) LIKE '%' || (SELECT q.names[1] FROM q) || '%'
  UNION ALL
  SELECT s.customer_profile_id, 'prefix'
  FROM customer_person s
  WHERE s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.relation = 'self'
    AND p_qr IS NULL AND (SELECT cardinality(q.names) FROM q) = 0
    AND ((app_search_fold(s.last_name) COLLATE "C" >= (SELECT q.prefix_lo FROM q)
          AND app_search_fold(s.last_name) COLLATE "C" < (SELECT q.prefix_hi FROM q))
      OR (app_search_fold(s.first_name) COLLATE "C" >= (SELECT q.prefix_lo FROM q)
          AND app_search_fold(s.first_name) COLLATE "C" < (SELECT q.prefix_hi FROM q)))
  UNION ALL
  SELECT p.id, 'phone'
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND p_qr IS NULL AND (SELECT cardinality(q.names) + cardinality(q.prefixes) FROM q) = 0
    AND p.phone_e164 LIKE '%' || p_digits[1] || '%'
  UNION ALL
  SELECT p.id, 'email'
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND p_qr IS NULL AND (SELECT cardinality(q.names) + cardinality(q.prefixes) + q.digit_count FROM q) = 0
    AND p.email_normalized LIKE '%' || p_email_fragment || '%'
  UNION ALL
  SELECT p.id, 'email_alt'
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
    AND p_qr IS NULL AND p_email_fragment IS NULL
    AND (SELECT cardinality(q.names) = 1 AND cardinality(q.prefixes) = 0 AND q.digit_count = 0 FROM q)
    AND p.email_normalized LIKE '%' || (SELECT q.names[1] FROM q) || '%'
  UNION ALL
  SELECT p.id, 'all'
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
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
  JOIN customer_person s
    ON s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.customer_profile_id = p.id
    AND s.relation = 'self'
  WHERE p.merged_into_id IS NULL
    AND (c.via IN ('email_alt', 'all') OR (
      app_search_fold(s.first_name || ' ' || s.last_name) LIKE ALL (
        SELECT '%' || t.v || '%' FROM unnest((SELECT q.names FROM q)) AS t(v))
      AND NOT EXISTS (
        SELECT 1 FROM unnest((SELECT q.prefixes FROM q)) AS t(v)
        WHERE NOT (app_search_fold(s.first_name) COLLATE "C" LIKE t.v || '%'
          OR app_search_fold(s.last_name) COLLATE "C" LIKE t.v || '%'))
      AND p.phone_e164 LIKE ALL (SELECT '%' || d.v || '%' FROM unnest(p_digits) AS d(v))
      AND (p_email_fragment IS NULL OR p.email_normalized LIKE '%' || p_email_fragment || '%')))
  ORDER BY p.id, word_start DESC, c.via = 'email_alt'
),
hits AS (
  SELECT coalesce(p.merged_into_id, p.id) AS profile_id, 0 AS base_tier, 'customer_number' AS matched_by,
    false AS word_start
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.customer_number = ANY (p_numbers)
  UNION ALL
  SELECT coalesce(p.merged_into_id, p.id), 0, 'phone', false
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.phone_e164 = p_phone_exact
  UNION ALL
  SELECT coalesce(p.merged_into_id, p.id), 0, 'email', false
  FROM customer_profile p
  WHERE p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.email_normalized = p_email_exact
  UNION ALL
  SELECT coalesce(p.merged_into_id, p.id), 0, 'qr', false
  FROM booking b
  JOIN customer_profile p
    ON p.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND p.id = b.booker_profile_id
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
    AND p.merged_into_id IS NULL
  JOIN customer_person s
    ON s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.customer_profile_id = b.profile_id
    AND s.relation = 'self'
  WHERE p_group_id IS NULL OR EXISTS (
    SELECT 1 FROM pricing_group_membership m
    WHERE m.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid
      AND m.customer_profile_id = b.profile_id AND m.group_id = p_group_id AND m.revoked_at IS NULL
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
LIMIT p_limit OFFSET p_offset
$$;
REVOKE ALL ON FUNCTION app_customer_search(text[], text[], text[], text, text, text, text[], text, uuid, date,
  timestamptz, timestamptz, timestamptz, timestamptz, text, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_customer_search(text[], text[], text[], text, text, text, text[], text, uuid, date,
  timestamptz, timestamptz, timestamptz, timestamptz, text, int, int) TO bts_app;
-- The new owner needs CREATE on the function's schema for the ownership change only; it never keeps it.
GRANT CREATE ON SCHEMA public TO bts_customer_search;
ALTER FUNCTION app_customer_search(text[], text[], text[], text, text, text, text[], text, uuid, date, timestamptz,
  timestamptz, timestamptz, timestamptz, text, int, int) OWNER TO bts_customer_search;
REVOKE CREATE ON SCHEMA public FROM bts_customer_search;

-- ADR-0007 + merge (ADR draft B): an imported history booking stays immutable, except that a merge may re-point its
-- booker (to_jsonb(NEW) equals to_jsonb(OLD) but for booker_profile_id and the audit columns). Builds on
-- 20261030131000_tighten_booking_guards: the platform restore, the pinned search_path and the promotion guard are kept.
CREATE OR REPLACE FUNCTION booking_imported_history_guard() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public AS $$ BEGIN
  IF current_user = 'bts_platform' AND current_setting('app.platform_restore', true) IS NOT DISTINCT FROM 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF OLD.origin = 'imported_history' THEN
    IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - '{booker_profile_id,updated_at,updated_by}'::text[]
        = to_jsonb(OLD) - '{booker_profile_id,updated_at,updated_by}'::text[] THEN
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
REVOKE EXECUTE ON FUNCTION booking_imported_history_guard() FROM PUBLIC;
