# Customer search and customer card — design (2026-10-30)

Card: `.wiki/features/customers.md`. Effective fidelity: **strict** (card `inherit`, CLAUDE.md `VISUAL_FIDELITY: strict`). ERD: `docs/erd.md` (Approved 2026-10-29), diagram 1 and the pending blocks `CustomerNote`, `PersonalDataAccess`, `SupportGrant`. Earlier designs this one builds on: `docs/superpowers/specs/2026-10-30-customer-booking-design.md` (bookings, orders, `SETTLEMENT`, strikes, `BookingEligibilityService`; this card runs after it and extends its contract additively), `2026-10-30-pricing-design.md` (groups, `CustomerGroupMembership`, `defaultValidUntil`; this card grants memberships), `2026-10-30-platform-administration-design.md` §11 (the binding XC-20 note handed to this card), `2026-10-29-accounts-sign-in-design.md` (walk-in profiles, ADR-0008 claims). Every call below was made by the architect without the owner and is recorded as a decision (§15.1); the two questions that need the owner are in §15.

## 1. Intent, goals, non-goals

**Intent.** Reception finds anyone in a 50 000-customer centre while typing, opens one card that shows everything the desk checks, and acts from there; staff clean up duplicates without losing a booking, a membership or a fee; a centre can stop one problem customer booking online; every card open, and every read by platform support, is on record.

**In scope**
- **CUS-1, NFR-1** one search box over name (diacritics and case ignored), phone, e-mail, customer ("membership") number and a scanned booking QR code; p95 < 300 ms at 50 000 customers, proven on real PostgreSQL.
- **CUS-6** at most 8 ranked results (exact identifier → booking today → recent visitor → name), the total, the prompt to refine, the link to the full list, "Nový zákazník" in the search and in the shared picker (with the AUTH-5 walk-in dialog over the existing `POST /customers/walk-in`).
- **CUS-2** the card: contact, groups with valid-until, student status (a desk-verified group), today's and upcoming bookings with the history count, unpaid items, late-cancellation and no-show count with the BKG-7 state, the staff block, notes, possible duplicates.
- **CUS-3 (v1 subset)** the actions that exist when this card ships: grant, renew and revoke a group membership (including "Ověřit studenta"), lift the BKG-7 limit, the trusted pay-later flag (BKG-5), block and unblock, edit contact, notes, merge. The action row is a seam the later cards fill (§8.3).
- **CUS-4** duplicate suggestions (same phone), dismissals, merge preview and merge; the ADR-0008 phone-match claim is this merge.
- **CUS-5, XC-16** opening the card writes `PersonalDataAccess` (`card_view`).
- **CUS-7** the per-centre staff block, enforced in the booking eligibility check and offered to later online sale paths.
- **XC-20** support access: a platform admin requests access to one centre, the centre admin approves it for at most 72 h, the support reads are pinned to four read routes and each one is logged (`support_view`), handed over by platform-administration §11.
- **XC-3** a customer, note, membership or grant of another centre answers 404.
- Screens: `screen-reception-customer-search`, `screen-reception-customer-card`, `screen-admin-customers`, plus the gap drawings of §11.2.

**Out of scope (owner card)**
- Credit balance and top-ups, passes, membership products, vouchers on the card (CRD-*, PAS-*, MEM-*, VOU-*) [credit, passes-memberships-vouchers]: their card blocks stay hidden (D3) and their merge steps plug into §7.3.
- Check-in from the card (CHK-3) [check-in]; take payment (PAY-*) [payments]; desk booking from the card and the calendar hover (BKG-8, CAL-2, `hover_view`) [reception-calendar]; MultiSport badges and lines (BEN-*) [benefit-cards].
- Student card type, the card-number field, the expiry e-mail and the customer's own status view (STU-1 details, STU-2) [student-status]: this card ships the generic desk-verified grant behind the drawn dialog.
- Export, anonymisation, deletion and their screens (GDPR-1–4, the "Exportovat" button, anonymised rows) [customer-data-gdpr]; this card leaves the seams in §7.4.
- Reading the personal-data log (the audit log screen, ADM-5) [centre-administration].
- `ExternalRef` re-pointing on merge [the import card, XC-27; seam §7.3].
- Sending any e-mail [notifications]; no row of this card enqueues one.
- Mobile screens (the client regenerates in `verify`).

## 2. Domain model

### 2.1 Live, merged and desk profiles
- **Live profile** = `mergedIntoId IS NULL` (GDPR later adds `anonymisedAt IS NULL` to the same predicate, §7.4). Search, lists, duplicates, claims and the e-mail uniqueness consider live profiles only.
- **Desk profile** = no `userAccountId` (walk-in or imported). **Account profile** = has one.
- **Merged profile** = `mergedIntoId` set: a record of what was merged, never shown in a list, never claimable, never a merge party again. Opening it answers 409 `CUSTOMER_MERGED` `details [survivorId]`; an exact customer number or QR token of a merged profile resolves to its survivor in search (old printed cards keep working).
- Chains are flattened: merging D into S re-points every profile already merged into D to S, so `mergedIntoId` always names a live profile.

### 2.2 Search (CUS-1, CUS-6)
Pure `src/customer-desk/search/search-query.ts` classifies the trimmed query (2–100 characters, whitespace collapsed, at most 4 tokens); `CustomerSearchService` then normalises its phone and e-mail candidates with `normalizePhone` and `normalizeEmail`, so the classifier imports nothing:
- **QR:** `^[A-Za-z0-9_-]{43}$` (the booking `qrToken` shape) → exact booking token → its booker (survivor if merged). Nothing else is tried.
- **Digit tokens** (a token whose characters are digits and `+ - / ( ) .` with ≥ 3 digits): a phone fragment (`phone_e164 LIKE %digits%`); the whole query as a phone through `normalizePhone(q, phoneRegionFor(centre))` (`src/customer/phone.ts`) for an exact match; the digits as a customer number, as typed and without leading zeros.
- **E-mail:** a token with `@` → exact `emailNormalized` (`normalizeEmail`) and a fragment.
- **Name tokens** (the rest): a token of ≥ 3 characters matches anywhere in the folded "first last"; a 2-character token matches the start of the folded first or last name; a single-character token is dropped. A query of exactly one name token of ≥ 3 characters also matches an e-mail fragment ("jana.n").
- Non-QR queries also match the raw trimmed query as a customer number (imported numbers such as `A-1234`).
- Token classes combine with AND ("novák 777" = name and phone); LIKE wildcards (`% _ \`) are escaped before folding.
- **Folding** is one database function, `app_search_fold(text)` = `lower(unaccent(text))` (§3.2), used by the indexes and the query alike; the web highlights with its own per-character NFD fold (`web/src/utils/searchHighlight.ts`), which agrees for Czech and Slovak.

**Ranking** (architect's call 4): tier 0 an exact identifier (phone, e-mail, customer number, QR); tier 1 an active booking starting on the centre's today; tier 2 a visit in the last 90 days (an active or `imported_history` booking that started before now), most recent first; tier 3 the rest. Within a tier: a name hit at a word start before one inside a word, then folded last name, first name, id. **Active** is the customer-booking definition restated (status not `cancelled` / `expired`, not a stale hold, `deletedAt` null; `origin <> imported_history` for today's bookings). The answer carries `total` (all live matches) and at most `limit` (default 8, max 8) hits.

### 2.3 The card (CUS-2)
One read composed from the profile (customer module tables), the memberships (pricing tables, read directly as pricing reads profiles), the notes and duplicates (this card) and one booking-owned reader (§7.2): upcoming bookings (today first, then the next 5), `historyCount` (bookings ever confirmed: status not `held` / `expired`), unpaid items (`SETTLEMENT.owedPastDue` and the outstanding due parts with their lines), strikes with the centre's BKG-7 rule and whether the customer is limited now.

### 2.4 Group memberships (CUS-3, STU-1, PRC-3)
- **Grant** into a non-archived group of this centre: `manual` (centre admin only, architect's call 15) or `desk_verified` (reception and up). `automatic` (the default group) and the P3 `membership` rule → 409 `GROUP_NOT_GRANTABLE`.
- `validFrom` = the centre's today. `validUntil` = `defaultValidUntil(rule, today, documentExpiry)` (`src/pricing/customer-groups/group-validity.ts`, the one implementation); a `document` group requires `validUntil` in the body (today ≤ date ≤ today + 10 years), every other rule forbids it (400 `INVALID_GROUP_VALIDITY`).
- **Renew** (architect's call 16): a grant into a group where the profile already has a non-revoked membership valid today or later, sourced `manual` / `desk_verified`, updates that row's `validUntil` (and `grantedByStaffId`, `source`) instead of inserting; the answer says `renewed: true`. A `membership`- or `imported`-sourced current row → 409 `GROUP_MEMBERSHIP_MANAGED` (imported: the centre's old system set it; staff revoke it first). The exclusion constraint stays the backstop (P2039 → 409 `GROUP_MEMBERSHIP_OVERLAP`, mapped by the model written, ADR-0042).
- **Revoke** sets `revokedAt` (idempotent); a price the customer already confirmed stays (PRC-7). `membership`-sourced rows → 409 `GROUP_MEMBERSHIP_MANAGED`.
- The write path lives in pricing: `GroupMembershipsService` (`src/pricing/customer-groups/group-memberships.service.ts`, new, exported), so student-status, passes and the importer reuse it. It takes `ConfigScope.lockShared()` (new in `src/tenancy/config-scope.ts`: `pg_advisory_xact_lock_shared` on the key `ConfigScope.lock()` takes exclusively), so a grant never races a group archive or a validity recompute, which keep taking the exclusive lock; grants never serialise against each other.

### 2.5 Block (CUS-7)
- `blockedAt`, `blockReason` (1–200 characters, staff-internal, never shown to the customer), `blockedByStaffId`; reception and up block and unblock (architect's call 14); both audited without the reason text (§6.3).
- Effect: `OnlineStandingService.onlineBlocked(tx, profileId)` (`src/customer/online-standing.ts`, new, exported by `CustomerModule`). `BookingEligibilityService` (customer-booking §2.7) calls it **first**: blocked → 409 `BOOKING_BLOCKED`; `DayMeDto.blocked.reason` gains `staff_block` (additive enum value; `owedMinor`, `strikes`, `depositMinor` null). Desk routes never call it. Later online sale paths (credit top-up, passes, vouchers) call the same service (seam, §17).
- Per centre: the same person's profile at another centre is untouched (ERD Choice 20).

### 2.6 BKG-7 lift and trusted pay later
- `POST …/booking-limit/lift` (reception and up) sets `bookingLimitLiftedAt = now`; strikes before it stop counting (customer-booking §2.7). Audited.
- `PUT …/pay-later { trusted }` (centre admin, BKG-5) sets `trustedPayLater`. Audited.

### 2.7 Contact edit (architect's call 17)
- Desk profile: first name, last name (`PlainName` rules, 1–100), phone (`INVALID_PHONE`), e-mail (`IsPlainEmail`, unique among live profiles → 409 `EMAIL_TAKEN`). Giving a desk profile an e-mail makes it claimable by a sign-up with that verified e-mail (ADR-0008), which is the intended claim path.
- Account profile: phone only; name or e-mail → 409 `CUSTOMER_FIELD_OWNED_BY_ACCOUNT` (the customer owns them through the account and `/me/profile`).
- `null` clears phone or e-mail; omitted leaves them (`T | null` vs `@NotRequired()`).

### 2.8 Notes
- Text 1–500 characters, no control characters except line breaks, plain text (rendered as text, XC-19 style); at most 200 live notes per profile (409 `CUSTOMER_NOTE_LIMIT`); no edit; delete = soft delete by the author or a centre admin (else 403 `FORBIDDEN`). `CustomerNote` is in `SOFT_DELETE_MODELS` (ERD Choice 7) and follows ADR-0041.

### 2.9 Duplicates and merge (CUS-4, ADR-0008)
- **Duplicate pair** = two live profiles of the centre with the same `phoneE164`, not dismissed (architect's call 12; e-mail is unique among live profiles, so a same-e-mail pair cannot exist). A group of three sharing a phone is three pairs. Dismissal stores the ordered pair (`profileAId < profileBId`).
- **Merge D into S** (architect's calls 8–11), in one transaction:
  1. `CustomerProfileLock.exclusive(tx, [S, D])` (§6.1).
  2. Both live at this centre (404 / 409 `CUSTOMER_MERGED`), `S ≠ D` (400 `MERGE_SAME_PROFILE`); both with accounts → 409 `MERGE_BOTH_SIGNED_IN`; D with an account and S without → 409 `MERGE_ACCOUNT_ON_DUPLICATE` (an account profile is never merged away, so `/me` and every online path keep their profile; the dialog orients the pair so the account holder survives).
  3. D: `mergedIntoId = S`, `mergedAt = now`, `updatedBy`; profiles merged into D → S.
  4. S keeps its own name, language, pick mode, trusted flag and limit lift; S's empty phone and e-mail are filled from D (the partial unique allows it once D is merged); a block on D is carried to S when S is not blocked (a merge never drops a block).
  5. Core moves: memberships (for each of D's non-revoked memberships overlapping one of S's in the same group, the one valid longer survives (null = permanent; tie → S's) and the other is revoked; then all of D's memberships, revoked ones included, re-point to S), notes re-point, dismissals naming D are deleted.
  6. Every registered `ProfileMergeStep` runs in order (§7.3). This card registers the booking step: bookings' `bookerProfileId`, booking participants from D's self person to S's, orders' payer, D's live watches (a duplicate of S's live watch for the same activity and day is soft-deleted first), pending outbox rows' recipient.
  7. Audit: one entry on S, one on D (§6.3).
- **What stays on D** (architect's call 9): append-only evidence (`ConsentRecord`, `Document`, `PersonalDataAccess`, `AuditLogEntry`, `BookingEvent` reach D through its bookings' ids anyway) and D's self `Person`. Readers that need "everything about this customer" (GDPR export, §7.4) use `mergedProfileIds(tx, S)` (`src/customer/merged-profiles.ts`, new).
- No undo (owner question Q2). The preview (`GET …/merge-preview`) shows both sides and every count before the confirm.

### 2.10 Personal-data views (CUS-5, XC-16, XC-20)
- `PersonalDataAccessService.record(tx, …)` (`src/audit/personal-data-access.service.ts`, new; exported by `AuditModule`) writes append-only `PersonalDataAccess` rows.
- **Staff card open** (`GET /customers/:id/card`): one `card_view` per actor and profile per 5 minutes (architect's call 6: refetches after each action or a focus refetch would otherwise drown the log; the first open of every 5-minute window is on record).
- **Support** (any of the four pinned reads): one `support_view` row per profile returned, with `supportGrantId`, never coalesced.
- Staff search results and the staff list are not logged (owner question Q1).
- The web never prefetches a card (no hover or loader prefetch), and the card query does not refetch on window focus.

### 2.11 Support access (XC-20)
- **Request** (platform console, `PLATFORM_HOST`): a platform admin asks for one centre with a reason (10–300 characters, said to be visible to the centre). The row binds the requester's own `UserAccount`, so no grant is ever made to an e-mail address (ADR-0018: nothing authorises by the account mirror's e-mail). One open request or active grant per centre and platform admin (409 `SUPPORT_REQUEST_OPEN`); a suspended centre → 409 `CENTRE_SUSPENDED` (its routes answer 503 anyway, ADR-0033).
- **States** (derived, never stored): `pending` (not approved, not declined, not revoked, requested < 24 h ago), `active` (approved, `validUntil > now`, not revoked), `expired`, `declined`, `revoked`.
- **Approve** (centre admin): 24, 48 or 72 h from now (a short fixed set); only a pending request (409 `SUPPORT_GRANT_NOT_PENDING`). **Decline** a pending one; **revoke** an active one (409 `SUPPORT_GRANT_NOT_ACTIVE`). All audited.
- **Use:** the platform admin signs in on the centre host (2FA, as every `staff` realm-role holder, ADR-0017). `AccessGuard` lets a caller with no `StaffMember` at the centre through a route declared `Access.staff(RECEPTION, { support: true })` only when the token carries `platform_admin`, `amr` has `otp` (else 403 `TWO_FACTOR_REQUIRED`) and an active grant names their account at this centre; otherwise the unknown-route 404 (ADR-0016). Exactly four routes declare it (§4.1); every mutation stays staff-only. `GET /me` answers `support: { grantId, validUntil } | null` so the web shows the read-only support layout.

## 3. Schema delta and ERD delta

Every new model is tenant-scoped with the audit block verbatim, `@@unique([centreId, id])`, composite tenant FKs, `onDelete: Restrict` for tenant references; references to `UserAccount` are plain FKs with `SetNull` like `AuditLogEntry` (ERD Choice 7: accounts are hard-deleted). Keys: `uuid(7)` where another row may reference it, `BigInt`/`Int` autoincrement where nothing does (Choice 41).

### 3.1 Prisma

| Model → table | Change |
|---|---|
| `CustomerProfile` → `customer_profile` (+) | `mergedIntoId String? @db.Uuid` (self, composite `[centreId, mergedIntoId] → [centreId, id]`, Restrict), `mergedAt Timestamptz(3)?`, `blockedAt Timestamptz(3)?`, `blockReason String?`, `blockedByStaffId String? @db.Uuid` (composite → `StaffMember`, Restrict); `@@unique([centreId, emailNormalized])` **removed** from the schema (replaced by the partial unique below); `@@index([centreId, mergedIntoId])` |
| `CustomerNote` → `customer_note` | `id uuid`, `customerProfileId`, `authorStaffId` (→ `StaffMember`), `text String`; `@@index([centreId, customerProfileId, createdAt])` |
| `PersonalDataAccess` → `audit_personal_data_access` | `id BigInt`, `actorAccountId String?` (→ `UserAccount`, SetNull), `customerProfileId`, `supportGrantId String?` (composite → `SupportGrant`, Restrict), `kind DataAccessKind`; `@@index([centreId, customerProfileId, createdAt])`, `@@index([centreId, actorAccountId, customerProfileId, createdAt])` |
| `SupportGrant` → `centre_support_grant` | `id uuid`, `granteeAccountId String?` (→ `UserAccount`, SetNull), `reason String`, `approvedAt Timestamptz(3)?`, `validUntil Timestamptz(3)?`, `grantedByStaffId String?` (composite → `StaffMember`, Restrict), `declinedAt Timestamptz(3)?`, `revokedAt Timestamptz(3)?`; `@@index([centreId, granteeAccountId])` |
| `CustomerDuplicateDismissal` → `customer_duplicate_dismissal` | `id Int`, `profileAId`, `profileBId` (both composite → `CustomerProfile`, Restrict), `dismissedByStaffId` (→ `StaffMember`); `@@unique([centreId, profileAId, profileBId])` |
| `CustomerGroupMembership` → `pricing_group_membership` (+) | `grantedByStaffId String? @db.Uuid` (composite → `StaffMember`, Restrict) |

**Enum** `DataAccessKind` (ERD values: `card_view`, `hover_view`, `export`, `document_download`, `support_view`; v1 writes `card_view` and `support_view`). `SOFT_DELETE_MODELS` (`api/src/prisma/soft-delete.extension.ts`) gains `CustomerNote`.

### 3.2 Hand-SQL in the generated migration `*_customers`
- `SELECT app_enable_tenant_rls('<table>')` for `customer_note`, `audit_personal_data_access`, `centre_support_grant`, `customer_duplicate_dismissal` (ADR-0010).
- **Extensions:** `CREATE EXTENSION IF NOT EXISTS pg_trgm; … unaccent; … btree_gin;` (all three are trusted extensions; the migration owner installs them).
- **Fold:** `CREATE FUNCTION app_search_fold(text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT SET search_path = pg_catalog, public AS $$ SELECT lower(public.unaccent('public.unaccent'::regdictionary, $1)) $$;` (the two-argument `unaccent` with a fixed dictionary is what makes the IMMUTABLE declaration true).
- **Indexes** (tenant-scoped GIN through `btree_gin`, §5):
  - `customer_person_search_trgm` `GIN (centre_id, app_search_fold(first_name || ' ' || last_name) gin_trgm_ops) WHERE relation = 'self'`;
  - `customer_person_last_prefix` `(centre_id, (app_search_fold(last_name) COLLATE "C"), (app_search_fold(first_name) COLLATE "C")) WHERE relation = 'self'` and `customer_person_first_prefix` `(centre_id, (app_search_fold(first_name) COLLATE "C")) WHERE relation = 'self'` (2-character prefixes and the list's name order);
  - `customer_profile_phone_trgm` `GIN (centre_id, phone_e164 gin_trgm_ops)`; `customer_profile_email_trgm` `GIN (centre_id, email_normalized gin_trgm_ops)`;
  - `booking_centre_starts` `(centre_id, starts_at)` (today's and the last 90 days' bookings for the ranking).
- **Partial unique:** drop `customer_profile_centre_id_email_normalized_key`; create `customer_profile_email_live` `UNIQUE (centre_id, email_normalized) WHERE merged_into_id IS NULL` (closes the accounts-sign-in note; GDPR supersedes it with its own condition).
- **CHECKs:** `customer_profile_block` (`blocked_at`, `block_reason`, `blocked_by_staff_id` all null or all set; reason 1–200); `customer_profile_merge` (`merged_into_id <> id`; `merged_into_id` and `merged_at` both null or both set; merged ⇒ `user_account_id IS NULL`); `customer_note_text` (1–500); `centre_support_grant_shape` (`reason` 10–300; `approved_at` ⇔ `valid_until`; `valid_until <= approved_at + interval '72 hours'`; not both approved and declined); `customer_duplicate_dismissal_order` (`profile_a_id < profile_b_id`).
- **Grants:** `REVOKE UPDATE, DELETE ON audit_personal_data_access FROM bts_app` (append-only, like the audit log, ADR-0028); `bts_platform` keeps its default access (the request route inserts through it).
- **Search function** `app_customer_search(...)` (§5.2): `LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public`, owner **`bts_customer_search`**, `REVOKE ALL … FROM PUBLIC; GRANT EXECUTE … TO bts_app`. The migration first asserts the role as `20261029184852_identity_writer_provisioned` does for `bts_identity_writer`: it exists, is NOLOGIN and NOSUPERUSER, **is** BYPASSRLS, and the migration role is a member; then `GRANT USAGE ON SCHEMA public`, column-level `GRANT SELECT` on exactly the columns the function reads (`customer_profile (id, centre_id, merged_into_id, customer_number, email_normalized, phone_e164)`, `customer_person (centre_id, customer_profile_id, relation, first_name, last_name)`, `booking (centre_id, booker_profile_id, starts_at, status, origin, hold_expires_at, qr_token, deleted_at)`, `pricing_group_membership (centre_id, customer_profile_id, group_id, valid_from, valid_until, revoked_at)`), `GRANT EXECUTE ON FUNCTION app_search_fold(text)`, the temporary `CREATE` on `public` for the ownership change only, `ALTER FUNCTION … OWNER TO bts_customer_search`, revoke `CREATE`.
- **Imported history and merge:** `CREATE OR REPLACE FUNCTION` for the trigger function behind `booking_imported_history_immutable` (customer-booking migration, not edited): an `UPDATE` of an `imported_history` row is allowed when `to_jsonb(NEW) - '{booker_profile_id,updated_at,updated_by}'` equals the same of `OLD`; every other update and every delete still raises.
- Role provisioning outside migrations (ADR-0010): `docker/postgres/init/01-roles.sql` gains `CREATE ROLE bts_customer_search NOLOGIN BYPASSRLS;` and `GRANT bts_customer_search TO <owner>`; `api/test/pglite-db.ts` and `api/test/config/pg-global-setup.ts` provision it; an existing dev volume needs the two statements by hand (`.wiki/dev-environment.md`); production: the realm/DB checklist open question.
- Risk: additive, plus the e-mail unique swap (no duplicates can exist among unmerged rows, since the old unique held). Roll-forward only.
- `api/test/customer-desk/customer-constraints.e2e-spec.ts` asserts every constraint, index, grant, the role checks and the trigger exemption by name with one violating (or one permitted) statement; `api/test/tenancy/tenancy-invariants.e2e-spec.ts` passes unchanged (it already covers the catalog shape of every new table).

### 3.3 ERD fragments (`api-dev` lands them with the schema, T1)

Diagram 1 relations added (the existing `CustomerProfile |o--o{ CustomerProfile : "merged into"`, `CustomerNote`, `PersonalDataAccess` and `SupportGrant` lines stay):

```mermaid
  CustomerProfile ||--o{ CustomerDuplicateDismissal : "is dismissed as duplicate"
  StaffMember ||--o{ CustomerDuplicateDismissal : dismisses
  StaffMember |o--o{ CustomerGroupMembership : grants
```

Blocks replacing the approved ones in diagram 1 (`CustomerProfile` lists every column this and the booking card implement; `lastActivityAt` and `anonymisedAt` stay "pending: customer-data-gdpr"):

```mermaid
  CustomerProfile {
    uuid id PK
    uuid centreId FK
    uuid userAccountId FK "nullable = desk profile; UK with centreId"
    uuid mergedIntoId FK "nullable; always a live profile (chains flattened)"
    timestamptz mergedAt "set iff mergedIntoId"
    string customerNumber UK "per centre; default from customer_number_seq, imported kept"
    string emailNormalized UK "per centre among unmerged profiles (partial)"
    string phoneE164 "indexed, trigram-indexed, not unique"
    string phoneRaw "as entered or imported"
    Language language
    BookingPickMode preferredPickMode
    bool trustedPayLater
    timestamptz bookingLimitLiftedAt
    uuid blockedByStaffId FK "nullable"
    timestamptz blockedAt "manual block, nullable"
    string blockReason "staff-internal"
    timestamptz lastActivityAt "pending: customer-data-gdpr"
    timestamptz anonymisedAt "pending: customer-data-gdpr"
  }
  CustomerNote {
    uuid id PK
    uuid centreId FK
    uuid customerProfileId FK
    uuid authorStaffId FK
    string text "1-500, plain"
  }
  PersonalDataAccess {
    bigint id PK
    uuid centreId FK
    uuid actorAccountId FK "nullable, SetNull"
    uuid customerProfileId FK
    uuid documentId FK "nullable, pending: document access"
    uuid supportGrantId FK "nullable, set for support_view"
    DataAccessKind kind
  }
  SupportGrant {
    uuid id PK
    uuid centreId FK
    uuid granteeAccountId FK "the requesting platform admin"
    string reason
    timestamptz approvedAt "nullable = not yet approved"
    timestamptz validUntil "approvedAt + at most 72 h"
    uuid grantedByStaffId FK "nullable until approved"
    timestamptz declinedAt
    timestamptz revokedAt
  }
  CustomerDuplicateDismissal {
    int id PK
    uuid centreId FK
    uuid profileAId FK "the smaller id"
    uuid profileBId FK "UK with profileAId"
    uuid dismissedByStaffId FK
  }
```

Diagram 2, `CustomerGroupMembership`: `verifiedByStaffId` is replaced by `uuid grantedByStaffId FK "nullable; staff who granted or verified at the desk"`; `cardType` stays "pending: student-status", `membershipId` "pending: passes".

**Entities rows** (replace or add):
- `CustomerProfile` | `customer_profile` | (approved text, plus:) A merge points the duplicate at a live survivor and moves its bookings, orders, memberships and notes; consents, documents and access logs stay on the duplicate. E-mail is unique among unmerged profiles. Search folds names, phone and e-mail through tenant-scoped trigram indexes. | AUTH-1, AUTH-2, AUTH-5, BKG-5, BKG-7, BKG-14, CUS-1, CUS-4, CUS-7, GDPR-1–4, PLT-4
- `CustomerNote` | `customer_note` | Staff notes on the customer card: plain text, author, date. Soft-deleted. | CUS-2
- `PersonalDataAccess` | `audit_personal_data_access` | Append-only log of staff and support views of a customer's personal data: card opens (once per actor and profile per 5 minutes), every support read with its grant; later hovers, exports and document downloads. | XC-16, CUS-5, XC-20, XC-25
- `SupportGrant` | `centre_support_grant` | A platform admin's request for access to one centre's customer data, approved by the centre admin for at most 72 h, declinable and revocable; states are derived from the timestamps. | XC-20
- `CustomerDuplicateDismissal` | `customer_duplicate_dismissal` | A pair of profiles staff marked as not duplicates, so the suggestion does not return. | CUS-4

**Enums:** `DataAccessKind` loses "pending".

**Design choices to append** (numbers continue after customer-booking's 50; renumber at landing if an earlier card adds more):
51. **Search folds through one immutable function in expression indexes** (`app_search_fold`), with `btree_gin` putting `centre_id` into each trigram index. Alternative: a stored search column, or one global trigram index. Why: one definition with nothing to keep in sync, and a centre's search never scans other centres' rows.
52. **`CustomerGroupMembership.grantedByStaffId`** replaces the pending `verifiedByStaffId`. Why: manual grants and desk verifications are both desk grants; one column answers "who" for both (the card's "ověřila Petra K.").
53. **A support grant starts as the platform admin's request** (`reason`, `approvedAt`, `declinedAt`; `grantedByStaffId` null until approved). Alternative: the centre admin types the grantee's e-mail. Why: the grant binds the requester's own account, never an e-mail (ADR-0018), and the centre admin cannot list platform admins.
54. **Duplicate dismissals are their own table.** Alternative: a flag on the profile. Why: "not a duplicate" is a fact about a pair, and a third profile with the same phone must still be suggested.
55. **E-mail is unique among unmerged profiles only** (partial unique). Why: a merged duplicate keeps its row as evidence without blocking the survivor from taking its e-mail.
56. **A merge moves ownership and leaves evidence.** Mutable rows that belong to the customer re-point to the survivor; append-only rows and the duplicate's self person stay and are reached through `mergedIntoId`. Alternative: re-point everything, or union at every reader. Why: append-only tables cannot be updated by design, and eligibility, debt, strikes and prices must see one profile without each reader knowing about merges.
57. **Booking today and last visit are derived from bookings**, not stored. Alternative: maintain `lastActivityAt` on every booking write. Why: no second source of truth; `lastActivityAt` keeps its approved GDPR meaning and arrives with that card.
58. **`CustomerNote.text`** is added (the approved block listed keys only).

## 4. API contract

Module **`api/src/customer-desk/`** (`customer-desk.module.ts` in `src/app.module.ts`; imports `AuditModule`, `AuthModule`, `CustomerModule`, `BookingModule`, `PricingModule`, `LoggingModule`, `TenancyModule`). The existing `src/customer/` keeps the customer-facing profile, walk-in and consent code and gains the shared profile helpers (§7.1); the new module holds every staff-facing customer route, so booking (which imports `CustomerModule`) and the desk never form a cycle. `src/customer-desk/config.ts`: tag `CUSTOMER_DESK_TAG = 'customer-desk'`, `SUPPORT_GRANTS_TAG = 'support-grants'`; paths reuse `CUSTOMERS_TAG = 'customers'` from `src/customer/config.ts` as the route prefix, plus `SEARCH_PATH`, `LIST_PATH`, `DUPLICATES_PATH`, `DISMISSALS_PATH`, `CARD_PATH`, `BOOKINGS_PATH`, `NOTES_PATH`, `BLOCK_PATH`, `BOOKING_LIMIT_LIFT_PATH`, `PAY_LATER_PATH`, `GROUP_MEMBERSHIPS_PATH`, `REVOKE_PATH`, `MERGE_PREVIEW_PATH`, `MERGE_PATH`, `SUPPORT_GRANTS_PATH`, `APPROVE_PATH`, `DECLINE_PATH`, and the param constants `CUSTOMER_PARAM`, `NOTE_PARAM`, `MEMBERSHIP_PARAM`, `GRANT_PARAM`.

### 4.1 Routes

**Access:** class level `Access.staff(StaffRoleEnum.RECEPTION)`; per-route overrides below; `{ support: true }` only on the four rows marked S. Centre scope `required`; suspended → 503 (ADR-0033). Every customer-desk response carries `Cache-Control: no-store` (`NoStoreInterceptor`, `src/common/interceptors/no-store.interceptor.ts`, new). Personal data and QR tokens never travel in a URL (architect's call 1): search and list are POST with a body; path params are ids only.

| Verb + route | Access | Body / query | Response |
|---|---|---|---|
| `POST /customers/search` | reception, S | `CustomerSearchDto` | 200 `CustomerSearchResultDto` |
| `POST /customers/list` | reception, S | `CustomerListQueryDto` | 200 `CustomerRowPage` |
| `GET /customers/duplicates` | reception | `PaginatedQuery` (pageSize ≤ 20) | 200 `DuplicatePairPage` |
| `POST /customers/duplicates/dismissals` | reception | `{ profileIds: [uuid, uuid] }` | 204 (idempotent) |
| `GET /customers/:customerId/card` | reception, S | — | 200 `CustomerCardDto` |
| `GET /customers/:customerId/bookings` | reception, S | `PaginatedQuery & { scope: upcoming \| past }` | 200 `CustomerBookingPage` |
| `PATCH /customers/:customerId` | reception | `UpdateCustomerContactDto` | 200 `CustomerContactDto` |
| `POST /customers/:customerId/notes` | reception | `{ text }` | 201 `CustomerNoteDto` |
| `DELETE /customers/:customerId/notes/:noteId` | reception | — | 204 (idempotent; another author's note as reception → 403) |
| `PUT /customers/:customerId/block` | reception | `{ reason }` | 200 `CustomerBlockDto` |
| `DELETE /customers/:customerId/block` | reception | — | 204 (idempotent) |
| `POST /customers/:customerId/booking-limit/lift` | reception | — | 200 `CustomerLimitDto` |
| `PUT /customers/:customerId/pay-later` | centre_admin | `{ trusted: boolean }` | 200 `{ trusted }` |
| `POST /customers/:customerId/group-memberships` | reception (manual groups: centre_admin, else 403 `FORBIDDEN`) | `GrantMembershipDto` | 201 `CustomerMembershipDto` (200 when `renewed`) |
| `POST /customers/:customerId/group-memberships/:membershipId/revoke` | reception (manual groups: centre_admin) | — | 200 `CustomerMembershipDto` (idempotent) |
| `GET /customers/:customerId/merge-preview` | reception | `duplicateId: uuid` | 200 `MergePreviewDto` |
| `POST /customers/:customerId/merge` | reception | `{ duplicateId }` | 200 `MergeResultDto` |
| `GET /support-grants` | centre_admin | — | 200 `SupportGrantDto[]` (last 20) |
| `POST /support-grants/:grantId/approve` | centre_admin | `{ hours: 24 \| 48 \| 72 }` | 200 `SupportGrantDto` |
| `POST /support-grants/:grantId/decline` | centre_admin | — | 200 `SupportGrantDto` |
| `POST /support-grants/:grantId/revoke` | centre_admin | — | 200 `SupportGrantDto` |
| `POST /platform/centres/:centreId/support-requests` | platformAdmin (`@CentreScope('none')`, ADR-0030) | `{ reason }` | 201 `PlatformSupportRequestDto` |
| `GET /platform/support-requests` | platformAdmin | — | 200 `PlatformSupportRequestDto[]` (the caller's, last 30 days) |

`GET /me` (customer module) gains `support: { grantId, validUntil } | null`. The platform routes live in `src/platform/support/` (platform module, `PlatformDb`, ADR-0031).

### 4.2 DTOs
Whitelisted, `forbidNonWhitelisted`; dates `IsLocalDate`; instants ISO with offset; ids `ParseUUIDPipe`; money minor-unit integers.
- **`CustomerSearchDto`** `{ q: string (2–100 after trim; 400 INVALID_SEARCH_QUERY), limit?: 1–8 (default 8) }`.
- **`CustomerSearchResultDto`** `{ total: int, items: CustomerHitDto[] }`.
- **`CustomerHitDto`** `{ id, customerNumber, firstName, lastName, phoneE164: string | null, email: string | null, hasAccount, matchedBy: name | phone | email | customer_number | qr, exact: boolean (tier 0), groups: HitGroupDto[] (valid today, by sortOrder, ≤ 3), owedMinor: int (0 = none), nextBooking: { date, startMinute, activityName, resourceName } | null (an active booking from now to the end of tomorrow), standing: blocked | limited | null }`; `HitGroupDto { groupId, name, joinRule, validUntil: date | null }`.
- **`CustomerListQueryDto`** extends `PaginatedQuery` (pageSize ≤ 100, default 50) `{ q?: string (2–100), groupId?: uuid }`; ordered by folded last name, first name, id; with `q` it is the search without the 8-row cap. `groupId` = members valid today (the default group = no filter); a foreign or unknown group → 404.
- **`CustomerRowPage`** (ADR-0022) `{ data: CustomerRowDto[], pageSize, pageNumber, pageCount, total, centreTotal }` (`centreTotal` = live profiles, the "4 812 zákazníků"); **`CustomerRowDto`** `{ id, customerNumber, firstName, lastName, phoneE164, email, hasAccount, groups: HitGroupDto[], owedMinor, standing, lastVisitDate: date | null, bookingCount: int (ever confirmed) }`.
- **`DuplicatePairPage`** `{ data: { a: ProfileSideDto, b: ProfileSideDto, reason: same_phone }[], …, total }` (pairs ordered by the newer profile's creation, newest first); **`ProfileSideDto`** `{ id, customerNumber, firstName, lastName, phoneE164, email, hasAccount, createdAt, bookingCount }`.
- **`CustomerCardDto`** `{ id, customerNumber, customerSince: date, firstName, lastName, phoneE164, email, language, hasAccount, trustedPayLater, blocked: { since, reason, byName } | null, groups: CustomerMembershipDto[] (non-revoked, valid today or later), grantableGroups: { groupId, name, joinRule, validity: GroupValidityDto }[] (non-archived manual and desk_verified; manual only for centre admins), debt: { owedMinor, items: DebtItemDto[] }, limit: CustomerLimitDto, bookings: { upcoming: CustomerBookingDto[], historyCount }, duplicates: ProfileSideDto[] (≤ 3), notes: CustomerNoteDto[] (newest 50), noteCount, viewer: { support: boolean, role: reception | centre_admin | null } }`. For a support viewer `blocked.byName`, note `authorName` and grant data are the same; `grantableGroups` is `[]`.
- **`CustomerMembershipDto`** `{ id, groupId, groupName, joinRule, source, validFrom, validUntil: date | null, grantedByName: string | null, grantedAt, revocable, revokedAt: string | null, renewed?: boolean }`.
- **`DebtItemDto`** `{ orderId, bookingId: uuid | null, kind: cancellation_fee | no_show_fee | charge, amountMinor, outstandingMinor, dueAt, booking: { date, startMinute, activityName, resourceName, payLater } | null, feeRateBp: int | null }` (the "Storno poplatek 50 % · Pozdní zrušení · St 22. 10. · 18:00 Kurt 4 · platba na místě" line).
- **`CustomerLimitDto`** `{ enabled (count > 0), count, periodDays, depositMinor, strikes, lateCancels, noShows, limited, liftedAt: string | null }`.
- **`CustomerBookingDto`** `{ id, date, startMinute, endMinute, minutes, activityName, resourceName, status (effective), payment: { state: paid | partly_paid | unpaid, payLater, outstandingMinor }, feeMinor: int | null }`; `CustomerBookingPage` per ADR-0022 (upcoming ascending, past descending).
- **`UpdateCustomerContactDto`** `{ firstName?, lastName?, phone?: string | null, email?: string | null }` (at least one field, 400 `VALIDATION_FAILED`); **`CustomerContactDto`** `{ id, firstName, lastName, phoneE164, email }`.
- **`CustomerNoteDto`** `{ id, text, authorName, createdAt, deletable }`.
- **`CustomerBlockDto`** `{ since, reason, byName }`.
- **`GrantMembershipDto`** `{ groupId, validUntil?: date }`.
- **`MergePreviewDto`** `{ survivor: ProfileSideDto, duplicate: ProfileSideDto, allowed, refusal: both_signed_in | account_on_duplicate | null, moves: { bookings, orders, memberships, notes, watches }, revokedMemberships: int, fills: (phone | email)[], carriesBlock: boolean }` (`moves` is the sum of every step's preview counts, keyed by the step's count names).
- **`MergeResultDto`** `{ survivorId, moved: Record<string, int> }`.
- **`SupportGrantDto`** `{ id, grantee: { name: string | null, email }, reason, requestedAt, state: pending | active | expired | declined | revoked, validUntil: string | null, approvedByName: string | null }`.
- **`PlatformSupportRequestDto`** `{ id, centre: { id, slug, name }, state, reason, requestedAt, validUntil: string | null, centreUrl }` (`centreUrl` from the centre's primary host, the platform module's existing host helper).

**Positional details** (ADR-0014): `CUSTOMER_MERGED [survivorId]`.

**New `ErrorCode` values** (T1; cs + en copy owned by the web tasks): `INVALID_SEARCH_QUERY`, `CUSTOMER_MERGED`, `MERGE_SAME_PROFILE`, `MERGE_BOTH_SIGNED_IN`, `MERGE_ACCOUNT_ON_DUPLICATE`, `CUSTOMER_FIELD_OWNED_BY_ACCOUNT`, `CUSTOMER_NOTE_LIMIT`, `GROUP_NOT_GRANTABLE`, `GROUP_MEMBERSHIP_MANAGED`, `NOT_A_DUPLICATE_PAIR`, `BOOKING_BLOCKED`, `SUPPORT_REQUEST_OPEN`, `SUPPORT_GRANT_NOT_PENDING`, `SUPPORT_GRANT_NOT_ACTIVE`. Reused: `NOT_FOUND`, `FORBIDDEN`, `TWO_FACTOR_REQUIRED`, `VALIDATION_FAILED`, `EMAIL_TAKEN`, `INVALID_PHONE`, `INVALID_GROUP_VALIDITY`, `CUSTOMER_GROUP_ARCHIVED`, `GROUP_MEMBERSHIP_OVERLAP`, `CENTRE_SUSPENDED`.

**Mappers** (`src/customer-desk/**`): `CustomerSearchMapper.toHit(row, extra: { groups, summary })`, `CustomerListMapper.toRow`, `CustomerCardMapper.toCard(profile, extra: { memberships, grantable, summary, duplicates, notes, staffNames, viewer, today })`, `CustomerMembershipMapper`, `DuplicatesMapper`, `MergeMapper`, `SupportGrantsMapper` (state derivation `support-grant-state.ts`, pure). No mapper touches the database.

**Client impact:** web `npm run generate-api`. `web/orval.config.ts` overrides the operations of `POST /customers/search` and `POST /customers/list` to generate query hooks (`query: { useQuery: true }`), since they are reads. Booking's `DayMeDto.blocked.reason` gains `staff_block` (additive). Mobile regenerates in `verify`.

## 5. Performance plan (NFR-1)

### 5.1 Why a definer function
Measured on PGlite 0.5.13 (the version in `api/`) with 200 000 persons, 50 000 at one centre: under `FORCE ROW LEVEL SECURITY`, `textlike` (`LIKE`) is not leakproof, so PostgreSQL may not use it as an index condition below the policy; the trigram index served only `centre_id` and every one of the centre's 50 000 rows was folded and filtered (125 ms for the bare match). The same match with an explicit centre filter and no RLS used the trigram condition (20 ms). The planner rule is the same on PostgreSQL 17 (security barrier quals; only leakproof quals are pushed into index conditions), and marking pg_trgm operators leakproof needs a superuser, so the search runs in **`app_customer_search`**, a `SECURITY DEFINER` SQL function owned by the NOLOGIN `bts_customer_search` (BYPASSRLS, column-level SELECT only, §3.2) that:
- applies the tenant predicate itself: `centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid` on every table it reads, so with no centre set it returns nothing (fail closed; asserted);
- takes only data parameters (no dynamic SQL), returns `(customer_profile_id uuid, tier int, matched_by text, word_start boolean, last_visit_at timestamptz, total bigint)` ordered and limited;
- is called by `CustomerSearchRepository` (`src/customer-desk/search/customer-search.repository.ts`) through `$queryRaw` tagged templates (parameterised), inside the request transaction as `bts_app`;
- is followed by normal RLS-bound Prisma reads of the returned ids (names, contact, memberships, the booking summary), so a row that RLS would hide is dropped and logged as an error (`customer search returned a row outside the centre`), never returned.

### 5.2 The function
Parameters: `p_name_tokens text[]` (≥ 3 characters, escaped), `p_prefix_tokens text[]` (2 characters, escaped), `p_digits text[]`, `p_phone_exact text`, `p_email_exact text`, `p_email_fragment text`, `p_numbers text[]`, `p_qr text`, `p_group_id uuid`, `p_day_start timestamptz`, `p_day_end timestamptz`, `p_recent_from timestamptz`, `p_now timestamptz`, `p_order text` (`rank` | `name`), `p_limit int`, `p_offset int`. Shape:
1. `hits`: a `UNION ALL` of identifier branches (customer number `= ANY`, exact phone, exact e-mail, QR via `booking.qr_token`; identifier hits on a merged profile map to `merged_into_id`) and the match branch (self persons whose folded name satisfies every name token by `LIKE '%'||app_search_fold(t)||'%'` and every prefix token by a first- or last-name prefix, AND-combined with phone fragments and the e-mail fragment as §2.2 says).
2. `best`: per profile the lowest tier and its `matched_by`; live profiles only; `p_group_id` → `EXISTS` a non-revoked membership valid on the centre's today.
3. `today` (MATERIALIZED): distinct bookers of active native bookings in `[p_day_start, p_day_end)`; `recent` (MATERIALIZED): `max(starts_at)` per booker over active or `imported_history` bookings in `[p_recent_from, p_now)` (served by `booking_centre_starts`).
4. Rank per §2.2 (`p_order = rank`) or by folded name (`name`), `count(*) OVER ()` as `total`, `LIMIT`/`OFFSET`.
The day bounds come from the centre's timezone through `src/catalogue/availability/local-time.ts` (public per `catalogue-public-surface`); `p_recent_from = p_now − 90 days`.

### 5.3 Budget and proof
- **Budget:** p95 ≤ 300 ms server time for `POST /customers/search` at 50 000 live profiles in the centre with other centres' rows present. Expected (from the probe): name match ≤ 30 ms, ranking CTEs ≤ 30 ms, enrichment of ≤ 8 hits (memberships, booking summary, debt) ≤ 20 ms.
- **Proof on real PostgreSQL** (`api/test/pg/customer-search-performance.e2e-spec.ts`, run by `npm run test:e2e:pg`, which already picks up `test/pg/`): in the run's migrated database it generates by SQL (`generate_series`, fixed seed) 50 000 profiles with self persons at jih (Czech first and last names drawn with realistic frequencies, the most common surname ≈ 2 %; 95 % with a phone, 60 % with an e-mail), 150 000 at three other centres, and 150 000 jih bookings over the last 120 days and the next 14; `ANALYZE`. It then sends, after 20 warm-up calls, 300 sequential `POST /customers/search` requests as test-reception over a fixed mix: 2-character prefixes, common 3-character fragments (≥ 1 000 matches), full names with and without diacritics, multi-token, phone fragments, full phones, e-mail fragments, customer numbers, a QR token and no-match queries. It asserts the overall p95 < 300 ms, prints p50 / p95 / max per class, and asserts, by `EXPLAIN (FORMAT JSON)` of the name branch run as `bts_customer_search`, that `customer_person_search_trgm` appears with the `~~` condition in its `Index Cond` (no `Seq Scan` on `customer_person`). The numbers go into the running notes.
- **On PGlite** the e2e suites prove the semantics (matching, ranking, merged resolution, fail-closed centre, support logging), not the timing; `api/test/pglite-db.ts` loads `pg_trgm`, `unaccent` and `btree_gin`.
- **Real-runtime evidence** (T2): with `npm run seed:volume` (§10.2) on the dev stack, 100 timed curls (§12, T2) give a p95 well under 300 ms.
- **Web:** debounce 150 ms, at most one request in flight (abort through the query signal), previous results kept while the next loads, so typing never flickers (design-language 1.1).

## 6. Concurrency, tenancy and audit

### 6.1 Profile lock protocol (merge safety)
- `CustomerProfileLock` (`src/customer/profile-lock.ts`, new, exported by `CustomerModule`): `exclusive(tx, profileIds)` takes `pg_advisory_xact_lock` on `hashtextextended('customer:' || id, 0)` for each id in sorted order; `share(tx, profileId)` takes the shared variant and then re-reads the profile (merged → 409 `CUSTOMER_MERGED`, gone → 404).
- The merge takes `exclusive` on both profiles. **Every desk write that attaches a row to a profile takes `share` first**: notes, grants, renewals, revokes, block, limit lift, pay later, contact edit (this card), and the reception-calendar desk booking later (binding note for that card, §17). A desk write racing a merge therefore either lands before it (and is moved) or waits and gets `CUSTOMER_MERGED`.
- Online paths need no lock: they act on the caller's account profile, which is never merged away (§2.9).
- Proven on real PostgreSQL in `api/test/pg/customer-merge-concurrency.e2e-spec.ts`: a note add held at its lock while a merge commits → 409 `CUSTOMER_MERGED`; a note added first → moved to the survivor; two crossed merges (A into B, B into A) → one 200, one 409 `CUSTOMER_MERGED`, no deadlock. PGlite (one connection) asserts only the lock calls (`jest.spyOn`), as the catalogue lock spec does.

### 6.2 Other concurrency
- Grants take `ConfigScope.lockShared()` (§2.4); the exclusion is the backstop.
- Support grant request: `PlatformDb.run` with a transaction-scoped advisory lock on `support:<centreId>:<accountId>` before the open-request check; approve, decline and revoke are conditional updates (`updateMany` with the state predicate in `where`, count 0 → 409), never read-then-write.
- Card-view coalescing reads then inserts without a lock; a race writes two rows, which is harmless.
- No hard row locks anywhere.

### 6.3 Tenancy and audit
- RLS on every new table; composite FKs; foreign ids in paths and bodies (`customerId`, `noteId`, `membershipId`, `groupId`, `duplicateId`, `profileIds`, `grantId`) → 404; the search function filters by the transaction's centre and its results are re-read under RLS (§5.1).
- **Audit** (ADR-0028; `AuditedEntity` gains `CustomerProfile`, `CustomerGroupMembership`, `CustomerNote`, `SupportGrant`): customer entries carry ids, dates, enums, booleans and **field names only, never personal values** (ADR draft E): contact edit `{ changedFields: ['phone'] }`; block `{ blocked: true }` / `{ blocked: false }` (no reason text); limit lift `{ bookingLimitLiftedAt }`; pay later `{ trustedPayLater }`; membership create / renew / revoke with `groupId`, `source`, `validFrom`, `validUntil`, `revokedAt`; note create / delete with `{ noteId }`; merge on S `{ mergedProfileId, moved: {…}, revokedMembershipIds, filledFields, blockCarried }` and on D `{ mergedIntoId }`; support grant `{ state, validUntil }`. None for a no-op.
- `PersonalDataAccess` is append-only by grant (§3.2) and carries no content, only who, whom, kind and grant.
- No personal data in logs: search terms travel in the body (the logging interceptor logs the route template and query keys only); `logging-pii.e2e-spec.ts` gains a search and a card request and asserts neither the query nor a name appears.

## 7. Seams and integration points

### 7.1 Customer module helpers (`src/customer/`, exported by `CustomerModule`)
- `live-profile.ts`: `LIVE_PROFILE = { mergedIntoId: null }`. T1 adds it to every profile lookup by e-mail, phone or account in `me.service.ts` (`findClaimable`, `findUnclaimedByPhone`, `assertEmailFree`, `findOwnProfile`) and `walk-in.service.ts` (the e-mail pre-check), so a merged duplicate is never claimed, matched or counted as an e-mail holder.
- `profile-lock.ts` (§6.1), `online-standing.ts` (§2.5), `merged-profiles.ts` (`mergedProfileIds(tx, survivorId)`, §7.4).

### 7.2 Booking reader (`src/booking/customer-summary/customer-bookings.reader.ts`, new, exported by `BookingModule`)
Added by this card's T3 inside the booking module, which owns the definitions it restates:
```ts
export interface CustomerBookingsReader {
  /** For search hits and list rows (≤ 100 ids): next booking until the end of tomorrow, last visit, count, debt, BKG-7 limited. */
  summaries(tx: TenantTx, profileIds: readonly string[], now: Date): Promise<Map<string, CustomerBookingSummary>>
  /** For the card: upcoming (today first, ≤ 5), history count, debt items, strikes and the rule. */
  card(tx: TenantTx, profileId: string, now: Date): Promise<CustomerCardBookings>
  /** The history dialog. */
  page(tx: TenantTx, profileId: string, scope: 'upcoming' | 'past', page: PaginatedQuery, now: Date): Promise<Paginator<CustomerBookingRow>>
}
```
- It uses `effectiveStatus`, the strike count of `BookingEligibilityService` (extracted to `src/booking/bookings/strikes.ts`, so eligibility and the reader share it) and `SETTLEMENT` (`owedPastDue`, `settled`) for every money figure; it never computes "paid" or "owed" itself.
- `booking-public-surface` (`api/.dependency-cruiser.cjs`) gains `customer-summary/customer-bookings\.reader` and `merge/booking-profile-merge` in its allowed targets, and `^src/customer-desk/` in its `from` exceptions only for those two files (§9).

### 7.3 Merge steps (`src/customer-desk/merge/profile-merge.port.ts`)
```ts
export const PROFILE_MERGE_STEPS = Symbol('PROFILE_MERGE_STEPS')
export interface ProfileMergeInput {
  survivorId: string; duplicateId: string; survivorPersonId: string; duplicatePersonId: string; now: Date
}
export interface ProfileMergeStep {
  /** Stable name, e.g. 'booking'; later 'credit', 'passes', 'benefit-cards', 'import'. */
  readonly name: string
  /** Read-only counts for the preview, e.g. { bookings: 3, orders: 3, watches: 0 }. */
  preview(tx: TenantTx, input: ProfileMergeInput): Promise<Record<string, number>>
  /** Moves the duplicate's rows in the merge transaction; returns the same count names. Throws to roll back. */
  merge(tx: TenantTx, input: ProfileMergeInput): Promise<Record<string, number>>
}
```
- `ProfileMergeModule` (global, `src/customer-desk/merge/profile-merge.module.ts`) provides `PROFILE_MERGE_STEPS` as a fixed ordered array built in that one file; it lists `BookingProfileMerge` (`src/booking/merge/booking-profile-merge.ts`), importing its class file only, exactly as ADR-0038's closure-impact binding does. Step classes inject nothing (the transaction is an argument) and import only pure helpers, so no module cycle forms.
- **Booking step (this card):** bookings `bookerProfileId` (imported history included, through the trigger exemption, §3.2), participants D-self → S-self, orders' `customerProfileId`, watches (soft-delete D's live duplicates of S's live watches per activity and day, then re-point), pending outbox rows' `recipientProfileId`. It never bumps a booking's `version` (a racing confirm or cancel is unaffected) and posts nothing.
- **Later steps (binding for their cards):** credit posts one `profile_merge` ledger transaction moving D's credit balance to S's account and leaves D's account at zero (ADR-0005; the enum value exists); passes and membership products re-point holdings; benefit cards re-point card uses; check-in re-points attendance; the import card re-points `ExternalRef` rows so a re-run upserts into S (ADR-0007: merged duplicates keep their old ids). Each adds its class to the array in `profile-merge.module.ts` and its preview counts to the dialog (G-M1 draws a generic count list).

### 7.4 GDPR (customer-data-gdpr)
- Export of S includes every profile in `mergedProfileIds(S)` (their consents, documents, access log rows).
- Deletion or inactivity anonymisation of S anonymises S and every profile merged into it in the same transaction.
- `anonymisedAt` joins `LIVE_PROFILE`, the search function's live predicate and the e-mail partial unique (superseding `customer_profile_email_live` with a new migration).
- The personal-data log is the source of the "who saw my data" part of an export, if the GDPR design wants it.

### 7.5 Card actions (CUS-3)
- The web action row reads `web/src/features/customers/card/cardActions.ts`: an ordered list of `{ key, label, icon, visible(card, viewer), onSelect }`. This card ships it empty of drawn actions (D2); check-in, payments, reception-calendar ("Nová rezervace"), credit and passes each add their entry and its route. The ⋯ menu (`CardMenu.tsx`) holds this card's actions (§11).

### 7.6 Pickers
- `web/src/components/customer-search/` (shared; `components-not-to-features` keeps it feature-agnostic): `CustomerSearchField` (the floating dropdown, keyboard, highlight, footer, "Nový zákazník"), `NewCustomerDialog` (walk-in over `POST /customers/walk-in`, prefilled from the query: digits → phone, otherwise first / last name), `useCustomerSearch`. `mode: 'navigate'` opens the card (the search box); `mode: 'pick'` returns the profile (reception-calendar's booking dialog).

## 8. Business rules per service

### 8.1 Search and list (`CustomerSearchService`, `CustomerListService`, T2)
- Parse (`search-query.ts`), compute today's bounds, call `app_customer_search`, re-read the hits under RLS (`customerProfile.findMany({ where: { id: { in } }, include self person })`), memberships valid today (one query), `CustomerBookingsReader.summaries` (one call), map in function order.
- `standing`: `blocked` when `blockedAt`; else `limited` when the reader says limited; else null.
- Support viewer: `PersonalDataAccessService.recordSupport(tx, profileIds, grantId)` for the returned ids.
- List: the same function with `p_order = name`, `p_limit = pageSize`, `p_offset = pageNumber × pageSize`; `centreTotal` by one `count` of live profiles; `bookingCount` and `lastVisitDate` from `summaries`.

### 8.2 Card (`CustomerCardService`, T3)
- `findFirst({ where: { id } })` → null → 404; merged → 409 `CUSTOMER_MERGED [survivorId]`.
- Memberships (non-revoked, `validUntil` null or ≥ today) with group names; grantable groups for the viewer's role; `CustomerBookingsReader.card`; duplicates of this profile (same phone, live, not dismissed, ≤ 3); newest 50 live notes and the count; staff names through `StaffMember → UserAccount` (`firstName lastName`, null until activated, ADR-0023).
- Then `PersonalDataAccessService.recordCardView(tx, profileId)`: staff → coalesced `card_view`; support → `support_view`.
- `GET …/bookings`: `CustomerBookingsReader.page`; a merged id → 409 as the card.

### 8.3 Desk writes (`CustomerContactService`, `CustomerNotesService`, `CustomerStandingService`, T5)
- Each starts with `CustomerProfileLock.share(tx, id)`.
- Contact: §2.7; P2002 on the e-mail → `EMAIL_TAKEN` mapped by the model written (`uniqueViolationFields`, ADR-0042); phones through `normalizePhone`.
- Notes: §2.8; delete reads the live note first, repeats `deletedAt: null` in its `softDelete` (ADR-0041).
- Block: `PUT` sets all three columns (re-block updates the reason); `DELETE` clears them.
- Lift and pay later: §2.6.
- Memberships: `GroupMembershipsService.grant(tx, { profileId, groupId, staffId, role, validUntil? })` / `revoke(tx, { membershipId, staffId, role })` in pricing (§2.4); the desk controller maps the result.

### 8.4 Duplicates and merge (`CustomerDuplicatesService`, `ProfileMergeService`, T6)
- Duplicates: pairs per §2.9, paged; `dismiss` validates that the two live profiles share a phone (400 `NOT_A_DUPLICATE_PAIR`), orders the ids, upserts.
- Preview: the same checks as merge without the lock, the core counts plus every step's `preview`.
- Merge: §2.9 in that order; returns the counts.

### 8.5 Support (`SupportGrantsService` T7; `SupportRequestsService` in `src/platform/support/` T7; `SupportGrantReader` in `src/auth/authorization/support-grant.reader.ts` T7)
- `SupportGrantReader.findActive(tx, accountId, now)` (core, reads only `centre_support_grant`, like `StaffAccessReader`).
- `AccessRequirement` `{ kind: 'staff'; minRole; support?: true }`; `Access.staff(minRole, { support: true })`; `AccessGuard` per §2.11; the actor context gains `support: { grantId } | null`.
- `src/auth/route-access.ts` and `test/auth/route-access-inventory.e2e-spec.ts`: the inventory pins exactly the four support routes and fails on any other route declaring it.
- Request: the platform admin's `UserAccount` by token subject (the account mirror the console keeps, ADR-0018); the centre must exist and be active.

## 9. Dependency-cruiser rules (`api/.dependency-cruiser.cjs`, T1)

| Rule | From | To (forbidden) |
|---|---|---|
| `customer-desk-public-surface` | `^src/(?!customer-desk/\|app\.module\.ts$)` | `^src/customer-desk/(?!(customer-desk\.module\|merge/profile-merge\.port)\.ts$)` |
| `customer-search-query-pure` | `^src/customer-desk/(search/search-query\|support/support-grant-state)\.ts$` | `^(src/\|generated\|node_modules/@nestjs\|node_modules/@prisma)` |
| `merge-steps-inject-nothing` | `^src/booking/merge/booking-profile-merge\.ts$` | `^(node_modules/@nestjs/\|src/(?!(customer-desk/merge/profile-merge\.port\|booking/bookings/booking-status\|prisma/prisma\.client)\.ts$))` |

`AccessGuard` reaches support grants only through `src/auth/authorization/support-grant.reader.ts`; `core-not-to-domain` already keeps `src/auth/` away from `src/customer-desk/` and `src/platform/`, so no extra rule is needed.

Changed: `booking-public-surface` allows `^src/customer-desk/` to reach `customer-summary/customer-bookings.reader.ts`, and `profile-merge.module.ts` to reach `merge/booking-profile-merge.ts`; `pricing-public-surface` allows `customer-groups/group-memberships.service.ts`. `customer-staff-isolated` is unchanged (`customer-desk` is neither). The web gets no new rule: `features/customers` and `features/support-access` stay apart through `features-not-to-each-other`, and the picker is in `components/`.

## 10. Seed

### 10.1 `api/prisma/seed/customers.seed.ts` (after booking in `index.ts`; T4)
Idempotent: fixed ids (`CUSTOMER_IDS` in `seed/people.ids.ts`), instants from the run's centre-local today (`D`), as the booking seed does. Every run first un-merges and un-blocks the seeded profiles and re-points their seeded bookings, orders and memberships back by fixed id, so QE's merge and block runs never leave the seed changed.

**Keycloak + identities (T1, ADR draft G):** `test-customer-blocked` (Petr Dvořák, subject …107), profiles at jih and sever; `test-customer-dup` (Tomas Cerny, subject …108), jih profile with e-mail and phone `+420 731 222 333`.

**Novák family (CUS-1, CUS-6), jih:**
- 12 desk profiles added to the two existing (test-customer "Jana Nováková", walk-in "Petr Novák" `+420 777 123 456`), 14 in all: 7 Novák / 7 Nováková, including "Jiří Novák" (`+420 777 123 789`) and "Marta Nováková" (`+420 608 777 123`).
- "Jiří Novák" has a desk booking today (Squash, 19:00, `confirmed_unpaid`); "Jana Nováková" has the booking seed's past bookings (a recent visitor); no other Novák has a booking in the last 90 days.
- So `novak` → 8 shown, total 14, Jiří first, Jana second; `+420 777 123 456` → Petr Novák alone, `exact`; `777 123` → Petr, Jiří, Marta.

**Eva Svobodová** (pricing seed's desk profile): Studenti until 2026-12-31 (pricing seed), Členové permanent granted by test-centre-admin, one booking today, two upcoming, a late-cancelled unpaid booking with a 150 Kč fee (unpaid, debt) and a late-cancelled seeded-paid booking with a 100 Kč fee covered by its payment (two strikes in 90 days → limited under jih's 2 / 90 / 1 000 Kč rule), note "Preferuje kurt 6" by test-reception.

**Duplicate pair:** "Tomáš Černý" (desk, phone `+420 731 222 333` only, one past and one upcoming booking with their orders) and "Tomas Cerny" (test-customer-dup, same phone, e-mail, one upcoming booking).

**Block:** Petr Dvořák blocked at jih by test-centre-admin, reason "Opakované neplacení", with its audit entry; his sever profile is not blocked.

**Support:** one expired grant for test-platform-admin at jih (approved 3 days ago for 24 h, by test-centre-admin), so the admin screen shows history and a new request is allowed.

**Reassigned seed lines (with reasons):**
- "Eva: credit 630 CZK" → credit (the ledger lands there).
- "Eva: a pass 3 of 5 squash left" → passes-memberships-vouchers (no pass tables yet).
- "Merge keeps the ledger of both" → this card proves the orders move; the ledger part is the credit card's merge step (§7.3).
- "Reception can still book him at the desk" (Petr Dvořák) → reception-calendar; this card proves that desk writes (a note, a grant) still work for him.

### 10.2 Search volume: `api/prisma/seed/volume.ts` (`npm run seed:volume`; T4)
- 50 000 synthetic desk profiles with self persons at jih, by one `generate_series` statement per table (`ON CONFLICT DO NOTHING`, fixed ids `c3000000-0000-4000-8000-<index>`).
- Names from Czech lists that never contain `nov`, `cern`, `svobod` or `dvor`, so the seeded counts above stay exact.
- Phones in `+420 790 000 000`–`+420 790 049 999` (no seeded number), e-mails `zakaznik.<n>@example.invalid` for 60 %.
- `npm run seed:volume -- --remove` deletes them by id prefix, as the owner.
- Opt-in (architect's call 23): the default seed keeps the drawn counts (the groups screen's member count, the list's total), and QE runs the NFR-1 evidence with the volume loaded.

## 11. Web (strict)

**Routes** (`web/src/app/routes.ts`): `CUSTOMERS_ROUTE = '/customers'`, `CUSTOMER_ROUTE = '/customers/:customerId'`, `ADMIN_SUPPORT_ACCESS_ROUTE = '/admin/support-access'`. A search query reaches the list through router state, never the URL.

**Navigation:** `StaffLayout` "Zákazníci" (reception and up) after "Kalendář" as drawn (before it while the calendar does not exist); "Přístup podpory" under Nastavení after "Personál" (`RequireStaff minRole="centre_admin"`, G-S1). `/` focuses the mounted `CustomerSearchField`, or opens `/customers` with it focused, from any staff screen except inside an input. Support session (`me.support`): `web/src/app/SupportLayout.tsx` with only search, list and card, the banner G-S3, every action hidden.

**`screen-reception-customer-search`** → `web/src/components/customer-search/`:
- `CustomerSearchField.tsx`: the input with the search icon and the `Esc` key hint; MUI `Popper` anchored under it (`search-pop`), floating, never pushing content.
- Rows: avatar initials, name with the matched part highlighted (`rc-hl`, `web/src/utils/searchHighlight.ts`), phone · e-mail or "č. <number>" (`tnum`), up to 3 badges in priority (block, BKG-7 limit, debt `b-unpaid` "Dluh 185 Kč", next booking `b-neutral` "Dnes 18:00 · Kurt 2", groups: `desk_verified` → `b-student`, others → `b-paid`, "Student do 30. 9. 2027"), chevron.
- `↑ ↓` move the highlight (`rc-active`), `Enter` opens, `Esc` or an outside click closes.
- Footer "4 zákazníci" (count copy pluralised by i18next); when `total > items` the refine line and "Celý seznam" (G-Q3); "Nový zákazník" row (G-Q4).
- `NewCustomerDialog.tsx` (G-Q4).

**`screen-reception-customer-card`** → `web/src/features/customers/card/`:
- `CustomerCardView.tsx`: the search field row, the header card (56 px avatar, name `t-page`, phone / e-mail / "č. 00317 · zákaznicí od 3. 2024" row, badges, "Upravit kontakt" icon → `EditContactDialog.tsx`, ⋯ → `CardMenu.tsx`); the action row from `cardActions.ts` (hidden while empty, D2).
- Two `cols`. Left: `DebtCard.tsx` (warning tint, items with "Zaplatit" hidden until payments, D6, caption "Dokud dluh nezaplatí, nemůže rezervovat online."), `UpcomingBookings.tsx` (time + day column, "Squash · Kurt 2 · 60 min", payment badge) + "Historie rezervací (46)" → `BookingHistoryDialog.tsx` (G-C5), `DuplicateNotice.tsx` ("Možný duplicitní profil … · vytvořen na recepci 14. 5. 2025" + "Sloučit profily" → `MergeDialog`). Right: `GroupsList.tsx` (rows with the icon, "do 30. 9. 2027 · ověřila Petra K. 12. 9. 2026", "Ověřit studenta" on desk-verified `document` groups → `VerifyDialog.tsx`, "Přidat do skupiny" → `GrantDialog.tsx`, row menu "Odebrat ze skupiny"), `LimitCard.tsx` ("Pozdní storna a nedostavení 1 z 2", the period and deposit caption, `b-checked` "Rezervace bez omezení" or the limited state G-C7, "Nedostavila se: 0 · Pozdě zrušila: 1"), `NotesList.tsx` ("Poznámky personálu", "Přidat" → inline composer G-C11, card per note with author and date).
- Every customer and staff string renders as a text child (centre text is data); dates through `web/src/utils/localTime.ts` in the centre's zone.
- The card query: no prefetch, `refetchOnWindowFocus: false`, invalidated after each mutation of this card.
- `CUSTOMER_MERGED` → navigate to the survivor with a toast (G-C1).

**`screen-admin-customers`** → `web/src/features/customers/list/`:
- `CustomersListView.tsx`: header "Zákazníci" + "4 812 zákazníků" (`centreTotal`), the search field (list mode, debounced, 2+ characters), the group filter `AppSelect` ("Všichni" = no filter, then groups by `sortOrder`; open-ended list → dropdown).
- `DuplicatesBanner.tsx`: "Našli jsme 3 možné duplicity", the first pair's sentence, "Není duplicita" / "Sloučit" → `MergeDialog`.
- `DataTable` columns Zákazník (name + phone or e-mail), Skupiny (badges, debt badge), Poslední návštěva ("Dnes", date), Rezervací; row click → card; paging G-L1.
- Footer caption "Každé otevření karty zákazníka se zapisuje do audit logu." (D5).

**Merge** → `web/src/features/customers/merge/MergeDialog.tsx` (G-M1): both sides, the survivor chosen by the dialog (account holder locked), the counts from `merge-preview`, the irreversibility note, "Sloučit profily" with the confirm interaction (design-language 5.2/2).

**Support access** → `web/src/features/support-access/SupportAccessView.tsx` (G-S1); platform console request → `web/src/features/platform-centres/SupportRequestDialog.tsx` + "Moje žádosti" (G-S2).

**i18n:** `customers.*`, `customerCard.*`, `customersList.*`, `customerMerge.*`, `supportAccess.*`, `errors.<CODE>` in cs and en. **Checklist (strict):** tokens only, `--mui-*` asserted on badges, the debt card tint, the highlighted row and the selected group in dialogs; ≥ 44 px for result rows, menu items, the filter and dialog controls; loading / empty / error states per the gap list; result rows enter with the load-in stagger (45 ms, capped at 8) on the first open only, never on each keystroke; reduced motion respected; full keyboard use (NFR-5): the dropdown, dialogs and the table.

### 11.1 Deviations from the mockups (each gets its strict-mode line in the running notes)
- **D1** The search footer reads "4 zákazníci" without "· 38 ms" (the mockup annotates NFR-1; a timing is not user copy).
- **D2** The card's quick-action row (Check-in, Přijmout platbu, Nová rezervace, Dobít kredit, Prodat permanentku) is hidden: none of those flows exist when this card ships; each later card adds its button through `cardActions.ts` (copy promises only what the system does).
- **D3** The card hides the "Kredit" stat, the "Permanentka" and "Členství Squash roční" cards until credit and passes; the right column starts with "Skupiny".
- **D4** "Ověřit studenta" has no "Číslo karty (nepovinné)" field (XC-14; student-status decides) and no "zákaznice dostane e-mail před vypršením" sentence (STU-2 / notifications not built); the group line reads "ověřila Petra K. 12. 9. 2026" without the card type ("ISIC") until student-status stores it.
- **D5** The list hides the "Kredit" column, the "Exportovat" button, the anonymised row and the captions about export and automatic anonymisation (credit, customer-data-gdpr); it keeps "Každé otevření karty zákazníka se zapisuje do audit logu.".
- **D6** Booking lines show the payment state ("Na recepci · 370 Kč", "Zaplaceno") instead of "2× MultiSport · ověřit při příchodu" / "Permanentka · 2 vstupy"; the MultiSport badge comes with benefit-cards; the debt item's "Zaplatit" comes with payments.
- **D7** "Blokace rezervací" (`b-noshow`) marks the staff block only; the BKG-7 limit has its own badge (G-Q6).
- **D8** A non-student desk-verified group (Senioři 65+) uses the `b-student` style without the student icon (G-Q6 draws it).
- **D9** The customer number shows zero-padded to 5 digits when it is numeric ("č. 00317"), as drawn; imported alphanumeric numbers show as stored (architect's call 21).

### 11.2 Gap drawings (the orchestrator draws them with `/generate-mockups` in gap mode before the web tasks)
Search and picker (before T8):
- **G-Q1** First load: skeleton rows in the panel; later keystrokes keep the previous rows with a thin progress line.
- **G-Q2** No match: "Nikoho jsme nenašli pro „xyz“" and the "Nový zákazník" row.
- **G-Q3** More matches than shown: 8 rows and the footer "Zobrazeno 8 z 14 · upřesněte hledání" with "Celý seznam".
- **G-Q4** The "Nový zákazník" row (search and picker) and `NewCustomerDialog` (Jméno, Příjmení, Telefon, E-mail nepovinný; prefilled from the query), with the phone-match notice ("Tento telefon už má Jana Nováková · Otevřít kartu") and `EMAIL_TAKEN` on the field.
- **G-Q5** Error row ("Hledání se nepodařilo" + "Zkusit znovu"); the query too short state (panel closed, nothing drawn) confirmed.
- **G-Q6** Badges not drawn: BKG-7 limit ("Rezervace jen se zálohou"), a non-student desk-verified group, more than 3 badges collapsed; a desk profile row (no account) if it needs a mark.
- **G-Q7** Tablet width (768 px) of the panel over the card page.

Card (before T9):
- **G-C1** Skeleton, the not-found state, the merged redirect toast ("Profil byl sloučen do profilu Tomas Cerny").
- **G-C2** The v1 header without the action row; the header of a desk profile ("Bez účtu · vytvořen na recepci 14. 5. 2025").
- **G-C3** The v1 two-column layout without the credit stat and product cards (D3).
- **G-C4** No debt (card hidden) and several debt items.
- **G-C5** No upcoming booking ("Žádná nadcházející rezervace"), and `BookingHistoryDialog` (Nadcházející / Proběhlé segmented, paged list with the past statuses of `screen-account-bookings`).
- **G-C6** `GrantDialog` (Skupina dropdown, the computed validity "Platí do 30. 6. 2027" / "Trvale", the date input for a document group), renew ("Prodloužit do"), revoke confirm, an empty groups list.
- **G-C7** BKG-7 states: limited ("Rezervace jen se zálohou 1 000 Kč" + "Zrušit omezení"), lifted ("Omezení zrušeno 30. 10."), rule off ("Pravidlo je vypnuté" or the card hidden: decide when drawing).
- **G-C8** Block: the ⋯ item "Zablokovat online rezervace", `BlockDialog` (reason, the explanation "Na recepci ho dál obsloužíte."), the blocked banner on the card (reason, who, when, "Odblokovat").
- **G-C9** The ⋯ menu contents (Sloučit profily, Zablokovat / Odblokovat, Povolit platbu později for admins) and the trusted pay-later line on the card.
- **G-C10** `EditContactDialog` for a desk profile (all fields) and an account profile (phone only, with "Jméno a e-mail si zákazník mění ve svém účtu").
- **G-C11** Notes: the composer, an empty list ("Zatím žádné poznámky"), a note's delete menu and confirm, "Zobrazit všechny (N)" beyond 50.
- **G-C12** Several duplicates (up to 3) on the card.
- **G-C13** Read-only card for support (no edit, menu, add or verify controls).

List and merge (before T10):
- **G-L1** Table skeleton, empty filter result, paging (the pager or "Načíst další"), the search field carrying a query from "Celý seznam".
- **G-L2** Duplicates banner after an action (the next pair, the count down), no duplicates (hidden), the dismissal toast.
- **G-M1** `MergeDialog`: the two sides, which one stays, the move counts (a generic list later cards extend), revoked memberships, filled contact fields, a carried block, the "nelze vrátit" note, the confirm interaction; the refusal states (both signed in; the account on the duplicate is never shown, the dialog swaps sides).

Support (before T11):
- **G-S1** Centre admin `/admin/support-access`: a pending request (platform admin's name and e-mail, reason, time; "Schválit" with 24 h / 48 h / 72 h as a segmented control; "Zamítnout"), an active grant ("Platí do 1. 11. 14:00", "Zrušit přístup"), history (expired, declined, revoked), the empty state; the nav item.
- **G-S2** Platform console: "Požádat o přístup k zákazníkům" on a centre (reason dialog), "Moje žádosti" with states and "Otevřít centrum".
- **G-S3** Support session on the centre host: the banner "Přístup podpory · jen čtení · do 1. 11. 14:00", the reduced nav, the expired state ("Přístup podpory skončil").

## 12. Tasks

At most 3 in parallel. Phase A: T1. Phase B: T2 ∥ T3 ∥ T4. Phase C: T5 ∥ T6 ∥ T7. **Gap drawings G-Q*, G-C*, G-L*, G-M1, G-S* before phase D.** Phase D: T8 ∥ T9 ∥ T11. Phase E: T10. Phase F: QE. Each task appends to the LOCKED plan's `## Implementation notes (running)` as it works and commits from a private index (`.wiki/dev-environment.md`, "Several agents at once"). **Per-task gate:** `npm run ts:check`, `npm run lint:check`, `npm run knip` in the touched workspace plus the touched test files; the full `node scripts/verify.mjs` (and `npm run test:e2e:pg` in `api/`) runs at phase end.

**Tokens:** as the pricing design §9 and the booking design §11 (`tok`, `ctok`, `$ADMIN`, `$REC`, `$CUST`, `J='-H "Host: jih.localhost"'`), plus `BLK=$(ctok test-customer-blocked); DUP=$(ctok test-customer-dup); PLAT=$(tok test-platform-admin); P='-H "Host: platform.localhost"'`.

**T1 (api-dev): schema, migration, ERD, foundations.**
- Files: `api/prisma/schema.prisma` + migration `*_customers` (§3.2); `docs/erd.md` (§3.3 fragments, Entities, Enums, Choices 51–58, `Last updated`); `docker/postgres/init/01-roles.sql`, `api/test/pglite-db.ts` (role + `pg_trgm`, `unaccent`, `btree_gin`), `api/test/config/pg-global-setup.ts`; `.wiki` changes go to the report (dev-environment lines for the role and the volume seed); `keycloak/realm-export.json` (2 users, ADR draft G); `api/prisma/seed/identities.seed.ts`, `people.ids.ts`; `src/common/dto/error.dto.ts` (14 codes); `src/common/dto/paginator.dto.ts` (`@IsInt()` on both, `@Min(1)` on `pageSize`); `src/common/interceptors/no-store.interceptor.ts`; `src/audit/audit.service.ts` (4 entity types), `src/audit/personal-data-access.service.ts`, `audit.module.ts`; `src/prisma/soft-delete.extension.ts` (`CustomerNote`); `src/customer/{live-profile.ts, profile-lock.ts, online-standing.ts, merged-profiles.ts, customer.module.ts}` and the `LIVE_PROFILE` filters in `me.service.ts`, `walk-in.service.ts`; `src/customer-desk/{customer-desk.module.ts, config.ts}`; `src/app.module.ts`; `api/.dependency-cruiser.cjs` (§9).
- Interfaces: `CustomerProfileLock.exclusive(tx, ids)` / `share(tx, id): Promise<LiveProfile>`; `OnlineStandingService.onlineBlocked(tx, profileId): Promise<boolean>`; `mergedProfileIds(tx, survivorId): Promise<string[]>`; `PersonalDataAccessService.recordCardView(tx, profileId)` / `recordSupport(tx, profileIds, grantId)`.
- Tests: `test/customer-desk/customer-constraints.e2e-spec.ts` (§3.2); `test/customer/{me.e2e-spec.ts, walk-in.e2e-spec.ts}` gain merged-profile cases (not claimed, e-mail free for a new walk-in); `test/common/paginator.e2e-spec.ts` (new: pageSize 0, 1.5 and pageNumber 0.5 → 400); `customer-desk/personal-data-access.e2e-spec.ts` (coalescing with a frozen clock; `UPDATE` / `DELETE` as `bts_app` denied).
- Accept: drift check empty; seed twice → identical counts; `tenancy-invariants` green.
- Evidence (psql, real stack): `\df+ app_customer_search` shows owner `bts_customer_search`, `SECURITY DEFINER`; `\d customer_profile` shows `customer_profile_email_live … WHERE merged_into_id IS NULL`; as `bts_app` without `app.centre_id`, `select count(*) from app_customer_search(…)` → 0; `SELECT * FROM customer_profile` as `bts_customer_search` (via `SET ROLE` from the owner) → permission denied on an ungranted column; `UPDATE audit_personal_data_access …` as `bts_app` → permission denied; an `UPDATE booking SET booker_profile_id = …` on an `imported_history` row → 1 row, `UPDATE booking SET ends_at = …` on it → raises.

**T2 (api-dev; after T1): search and list.**
- Files: `src/customer-desk/search/{search-query.ts, customer-search.repository.ts, customer-search.service.ts, customer-search.controller.ts, customer-search.dto.ts, customer-search.mapper.ts}`, `src/customer-desk/list/{customer-list.service.ts, customer-list.controller.ts, customer-list.dto.ts, customer-list.mapper.ts}`; the `app_customer_search` body lands in T1's migration (T2 owns its tests and may only supersede it through a new migration); `test/customer-desk/{search-query.e2e-spec.ts (probe, pure), customer-search.e2e-spec.ts, customer-list.e2e-spec.ts}`, `test/pg/customer-search-performance.e2e-spec.ts`.
- Tests: folding (Nováková / novakova / NOVÁ), 2-character prefixes, multi-token AND, phone fragments and exact (national and international forms), e-mail, numbers with and without leading zeros, QR → booker, merged → survivor on identifiers and absent on names, every tier order (frozen clock), total vs items, limit, list order and paging, group filter (today's validity), foreign group 404, escaped `%` and `_`, 400 on 1 and 101 characters; support viewer gets `support_view` rows per hit; RLS drop of a forged row (a definer stub in the spec) logged and not returned.
- Evidence (`$J`, `$REC`): `curl -s -X POST localhost:8080/customers/search $J -H "Authorization: Bearer $REC" -H 'Content-Type: application/json' -d '{"q":"novak"}'` → `total 14`, 8 items, Jiří Novák first, then Jana Nováková; `{"q":"+420 777 123 456"}` → Petr Novák, `exact: true`; `{"q":"777 123"}` → 3; `{"q":"Svobodova"}` → Eva with Studenti and `owedMinor 15000`, `standing limited`; `POST /customers/list {"groupId":"<studenti>"}` → Eva, test-customer; with `npm run seed:volume`: `for i in $(seq 100); do curl -s -o /dev/null -w '%{time_total}\n' -X POST … -d "{\"q\":\"$(shuf -n1 queries.txt)\"}"; done | sort -n | sed -n 95p` < 0.300 (the 20-query file is in the report); `npm run test:e2e:pg` green with the performance spec and its printed p95.

**T3 (api-dev; after T1): card, booking reader, view log.**
- Files: `src/customer-desk/card/{customer-card.controller.ts, customer-card.service.ts, customer-card.dto.ts, customer-card.mapper.ts}`, `src/customer-desk/card/customer-bookings.controller.ts` (`GET …/bookings`); `src/booking/customer-summary/{customer-bookings.reader.ts, customer-bookings.types.ts}`, `src/booking/bookings/strikes.ts` (extracted; `eligibility.service.ts` uses it), `src/booking/booking.module.ts` (export); `test/customer-desk/{customer-card.e2e-spec.ts, customer-bookings.e2e-spec.ts}`, `test/booking/customer-bookings-reader.e2e-spec.ts`.
- Tests: every card field from the seed shapes; upcoming order and the 5 cap; history count rules; debt items through the interim `SETTLEMENT` (fee parts only); strikes and limited with and without a lift; duplicates excluding dismissed and merged; notes order and the 50 cap; staff names null before activation; grantable groups by role; merged → 409 with the survivor; foreign id → 404; one `card_view` per 5 minutes (frozen clock), none for search; `Cache-Control: no-store`.
- Evidence (`$REC`): `GET /customers/<eva>/card` → Studenti until 2026-12-31 and Členové permanent, 1 today + 2 upcoming, `debt.owedMinor 15000` with one item, `limit { strikes 2, count 2, limited true }`, note "Preferuje kurt 6"; psql: `select kind, actor_account_id, created_at from audit_personal_data_access where customer_profile_id = '<eva>'` → one `card_view` by test-reception; a second GET within 5 minutes → still one row.

**T4 (api-dev; after T1): seed.** Files: `api/prisma/seed/{customers.seed.ts, volume.ts, index.ts, people.ids.ts}`, `api/package.json` (`seed:volume`). Accept: seed twice → identical counts; a merged and blocked seed state is restored by a rerun; the T2–T7 evidence numbers hold on a fresh seed. Evidence: psql counts (14 Novák/Nováková at jih; Petr Dvořák blocked at jih only; the expired grant), `npm run seed:volume` then `select count(*) from customer_profile where centre_id = '<jih>'` ≥ 50 000, then `-- --remove` restores the count.

**T5 (api-dev; after T3): desk writes, memberships, the block in booking.**
- Files: `src/customer-desk/contact/*`, `src/customer-desk/notes/*`, `src/customer-desk/standing/*` (block, limit lift, pay later), `src/customer-desk/memberships/{customer-memberships.controller.ts, customer-memberships.dto.ts, customer-memberships.mapper.ts}`; `src/pricing/customer-groups/group-memberships.service.ts`, `src/tenancy/config-scope.ts` (`lockShared`), `src/pricing/pricing.module.ts` (export); `src/booking/bookings/eligibility.service.ts` (the block first), `src/booking/availability/booking-availability.dto.ts` (`staff_block`); tests `test/customer-desk/{customer-contact, customer-notes, customer-standing, customer-memberships}.e2e-spec.ts`, `test/pricing/group-memberships.e2e-spec.ts`, `test/booking/bookings.e2e-spec.ts` + `booking-availability.e2e-spec.ts` (blocked cases), `test/catalogue/catalogue-write-lock.e2e-spec.ts` style lock assertions for `share` and `ConfigScope.lockShared`.
- Tests: §2.4–2.8 rules and each error; audit entries without personal values; manual group as reception → 403; renew vs insert; `GROUP_MEMBERSHIP_MANAGED`; overlap backstop mapping; notes cap, delete rights, soft delete; block → hold 409 `BOOKING_BLOCKED`, `me.blocked.reason staff_block`, sever unaffected; lift → limited false.
- Evidence (`$J`): as `$BLK` `POST /bookings` on Squash D+3 → 409 `BOOKING_BLOCKED`; the same with `-H "Host: sever.localhost"` on a sever activity → not `BOOKING_BLOCKED`; as `$REC` `POST /customers/<petr-dvorak>/notes {"text":"Volal kvůli dluhu"}` → 201 (desk still serves him); `DELETE …/block` as `$REC` → 204, then his hold → no longer `BOOKING_BLOCKED`; re-block with the seed reason; as `$REC` `POST /customers/<eva>/group-memberships {"groupId":"<studenti>","validUntil":"2027-06-30"}` → 200 `renewed: true`; as `$REC` grant Členové → 403; as `$ADMIN` → 201 or `renewed`; `POST …/booking-limit/lift` → `limited false`; psql: the audit rows carry `changedFields` and no names.

**T6 (api-dev; after T3): duplicates and merge.**
- Files: `src/customer-desk/duplicates/*`, `src/customer-desk/merge/{profile-merge.port.ts, profile-merge.module.ts, profile-merge.service.ts, merge.controller.ts, merge.dto.ts, merge.mapper.ts, membership-merge.ts}`, `src/booking/merge/booking-profile-merge.ts`; tests `test/customer-desk/{duplicates.e2e-spec.ts, merge.e2e-spec.ts}`, `test/pg/customer-merge-concurrency.e2e-spec.ts`.
- Tests: pairs (three sharing a phone → three pairs), dismissal and its validation; preview counts equal the merge's; account rules; chain flattening; contact fill; block carry; membership overlap resolution (longer wins, tie → survivor); bookings incl. an imported-history row, participants, orders, watches dedupe, pending outbox; D's consents and access rows untouched; survivor's eligibility now counts D's strikes and fee debt; `CUSTOMER_MERGED` on every desk route and the card for D; e-mail of D freed for a new walk-in; audit pair.
- Evidence (`$J`, `$REC`): `GET /customers/duplicates` → the Tomáš Černý / Tomas Cerny pair; `GET /customers/<tomas-cerny>/merge-preview?duplicateId=<tomas-cerny-desk>` → `allowed`, `moves.bookings 2`, `orders 2`; `POST …/merge` → 200; `GET /customers/<tomas-cerny>/card` → 3 bookings (2 moved), `historyCount` incl. the past one; `GET /customers/<desk>/card` → 409 `CUSTOMER_MERGED` with the survivor id; `GET /me/bookings?scope=upcoming` as `$DUP` → both upcoming bookings; psql: `select merged_into_id from customer_profile where id = '<desk>'`; rerun the seed → the pair is back.

**T7 (api-dev; after T1): support access.**
- Files: `src/auth/authorization/{access.decorator.ts, access.guard.ts, actor-context.store.ts, support-grant.reader.ts}`, `src/auth/route-access.ts`; `src/customer-desk/support/{support-grants.controller.ts, support-grants.service.ts, support-grants.dto.ts, support-grants.mapper.ts, support-grant-state.ts}`; `src/platform/support/{support-requests.controller.ts, support-requests.service.ts, support-requests.dto.ts, support-requests.mapper.ts}` + `platform.module.ts`; `src/customer/{me.dto.ts, me.service.ts, me.mapper.ts}` (`support`); the `{ support: true }` declarations on the four routes (T2/T3 files, one line each); tests `test/auth/{access.e2e-spec.ts, route-access-inventory.e2e-spec.ts}`, `test/customer-desk/support-grants.e2e-spec.ts`, `test/platform/support-requests.e2e-spec.ts`.
- Tests: the XC-20 scenario (no grant → 404 on all four routes; pending → 404; approved → 200 and one `support_view` per profile with the grant id; expired (frozen clock) → 404; revoked → 404); no `otp` → 403; every mutation with a grant → 404; a staff member who is also a platform admin → staff path, `card_view`; request rules (one open, suspended centre, reason length); approve / decline / revoke state rules and races (two approves → one 409); audit; the inventory refuses a fifth support route.
- Evidence: `curl -X POST localhost:8080/platform/centres/<jih>/support-requests $P -H "Authorization: Bearer $PLAT" -d '{"reason":"Zákaznice hlásí chybu v kartě"}'` → 201 `pending`; `POST /customers/search` on `$J` with `$PLAT` → 404; as `$ADMIN` `POST /support-grants/<id>/approve {"hours":24}` → `active`; the same search → 200; `GET /customers/<eva>/card` → 200 with `viewer.support true`; `PATCH /customers/<eva>` with `$PLAT` → 404; psql: `support_view` rows with the grant id; `POST …/revoke` → the next read 404.

**T8 (web-dev; after T2 and G-Q1–G-Q7): search field, picker, new customer.** Files: `web/src/components/customer-search/*`, `web/src/utils/searchHighlight.ts` (+ tests), `web/orval.config.ts` (query overrides), `StaffLayout.tsx` ("/" handler, nav item), routes, i18n, RTL + MSW tests (far-timezone pattern). Evidence (agent-browser, test-reception + TOTP, `http://jih.localhost:5173/customers`): "/" focuses; typing `nová` shows the floating panel over the page (nothing moves: the main content's bounding box unchanged), highlighted "Nová"; `novak` → 8 rows, "Zobrazeno 8 z 14 · upřesněte hledání", Jiří first with "Dnes 19:00 · Kurt …"; ↑↓ Enter opens a card (T9 route) or the stub; `xyz123` → "Nový zákazník" → dialog prefilled → create → the new card opens; `--mui-*` on badges asserted.

**T9 (web-dev; after T3, T5 and G-C1–G-C13): the card.** Files: §11 `features/customers/card/*`, routes, i18n, tests. Evidence (agent-browser, test-reception): Eva's card as drawn under D2–D4 (Studenti and Členové rows, Nezaplaceno 150 Kč with the fee line, two upcoming plus today, "Pozdní storna a nedostavení 2 z 2" limited, note); add a note → appears with "Test Reception · <today>"; "Ověřit studenta" → date 30. 6. 2027 → the row updates; block Petr Dvořák flow (reason, banner, unblock, re-block); "Zrušit omezení" on Eva; psql shows exactly one `card_view` row for the session's first open.

**T10 (web-dev; after T6, T9 and G-L1, G-L2, G-M1): list, duplicates, merge.** Files: §11 `features/customers/list/*`, `features/customers/merge/*`, i18n, tests. Evidence (agent-browser, test-centre-admin): `/customers` with "N zákazníků", the group filter "Studenti" → Eva and Jana; the duplicates banner with the Černý pair → "Sloučit" → the dialog counts → confirm → the survivor's card with the moved bookings; the seed rerun restores the pair (QE runs it after).

**T11 (web-dev; after T7 and G-S1–G-S3): support access.** Files: `features/support-access/*`, `features/platform-centres/SupportRequestDialog.tsx` (+ the list), `app/SupportLayout.tsx`, `app/router.tsx`, routes, i18n, tests. Evidence (agent-browser): test-platform-admin on `http://platform.localhost:5173` requests jih → "čeká"; test-centre-admin on `/admin/support-access` approves 24 h; test-platform-admin opens jih → the support layout, searches `svobodova`, opens Eva read-only with the banner; the admin revokes → the next search shows "Přístup podpory skončil".

**QE (phase end, quality-engineer):** runs `npm run test:e2e`, `npm run test:e2e:pg` and `node scripts/verify.mjs`, then the real stack per the doctrine, with `npm run seed:volume` loaded for the NFR-1 flow and removed after. Authors and commits `e2e/web/specs/customer-search.spec.ts`, `customer-card.spec.ts`, `customers-list.spec.ts`, `support-access.spec.ts`, each cleaning up (notes deleted, blocks and memberships restored, the merge undone by `npm run seed` in its `afterAll`, grants revoked). Flows:
- CUS-1/NFR-1: the T2 timing loop on the volume and a typing run in the browser (results while typing, no layout shift).
- CUS-6: ranking (`novak`, the phone, the today booking), total and refine, "Celý seznam" into the list, "Nový zákazník" creating a walk-in.
- CUS-2/3: Eva's card per the seed; grant, renew, revoke; limit lift; notes; contact edit on a desk and an account profile.
- CUS-4: merge the Černý pair; the ADR-0008 claim case (test-claimer style: a desk profile with the account's phone) merged at the desk.
- CUS-5/XC-16: exactly one `card_view` per first open (psql); none for search.
- CUS-7: Petr Dvořák refused online at jih, fine at sever, served at the desk (a note); block and unblock audited.
- XC-3: sever ids on jih → 404 on every route (api), a sever customer id in the jih web URL → the not-found state.
- XC-20: the T11 flow plus 404 after expiry (short grant set by psql on the dev DB, restored).
- The 8-item checklist on every screen; every amount shown came from a card, hit or row DTO (network log).

### 12.1 Security test plan
- **Staff routes** (`expectStaffProtected`, every customer-desk route): no token 401; customer token → the unknown-route 404; foreign-centre staff → 404; no `otp` → 403 `TWO_FACTOR_REQUIRED`; reception on `PUT …/pay-later`, the support-grant routes → 403 `FORBIDDEN`; reception granting or revoking a manual group → 403; reception deleting another author's note → 403.
- **Support** (`expectSupportProtected`, new in `test/utils/security.utils.ts`): the four support reads per §8.5 states; every other route with an active grant → 404; the inventory pins the four.
- **Platform routes:** wrong host → 404; customer or staff token → 404; no `otp` → 403 (ADR-0030).
- **XC-3** (`expectForeignCentre404`): `customerId`, `noteId`, `membershipId`, `groupId`, `duplicateId`, `profileIds`, `grantId` with sever's ids on jih; the search function under `app.centre_id` = sever never returns a jih id (spec with a jih-only name).
- **Whitelist 400s:** `mergedIntoId`, `blockedAt`, `blockedByStaffId`, `userAccountId`, `customerNumber`, `emailNormalized`, `phoneE164`, `trustedPayLater` on `PATCH`; `authorStaffId`, `createdAt` on notes; `validFrom`, `source`, `revokedAt`, `customerProfileId`, `grantedByStaffId` on grants; `survivorId` on merge; `validUntil`, `approvedAt`, `grantedByStaffId` on approve; `hours: 73` and `hours: 12` → 400; `granteeAccountId` on the platform request.
- **Injection:** search terms with `%`, `_`, `\`, quotes, `'; drop table`, and 100-character unicode → only literal matches (parameterised function, escaped LIKE).
- **Definer function:** no centre → empty; `EXECUTE` denied to `bts_platform` and PUBLIC; the role cannot log in; column grants only (constraints spec).
- **Append-only:** `audit_personal_data_access` and `audit_log_entry` UPDATE / DELETE denied for `bts_app`.
- **Merge abuse:** an account profile cannot be the duplicate; a merged profile cannot be merged, edited or noted; a block survives a merge; the e-mail of a merged profile cannot be claimed through `/me/profile`.
- **No PII leaks:** search queries absent from logs (`logging-pii.e2e-spec.ts`); audit and access rows hold ids, dates and field names only (asserted on the written rows); `Cache-Control: no-store` on every customer-desk answer; no customer data or QR token in any URL the web builds (RTL asserts the router state for "Celý seznam").

## 13. Review focus

- `app_customer_search`: static SQL only; the centre predicate on every table it touches; `NULLIF(current_setting(…, true), '')` fails closed; the column grants match what it reads; its results are re-read under RLS.
- The restated "active booking" predicate equals customer-booking's in the function, the reader and the merge step.
- `LIVE_PROFILE` on every profile lookup by e-mail, phone or account (me, walk-in, search, duplicates, card).
- Every desk write takes `CustomerProfileLock.share` before its first read; the merge takes `exclusive` in sorted order.
- Merge: nothing append-only is updated; the imported-history trigger exemption allows only `booker_profile_id`; the booking step never bumps `version`; an account profile is never the duplicate.
- Grants only through `GroupMembershipsService` with `ConfigScope.lockShared()`; validity only through `defaultValidUntil`.
- Audit and access rows carry no personal values; the block reason never reaches a customer-facing DTO or `me.blocked`.
- Support: only the four pinned routes; mutations 404 with a grant; every support read writes its rows.
- Web: no card prefetch, no query in URLs, centre-zone dates, the floating panel never shifts layout.

## 14. Risks

- **Card size.** Eleven tasks and a support flow across three hosts. Mitigation: phases gate the web on drawings; T7 and T11 are separable if the orchestrator wants a follow-up card (the binding note keeps them here).
- **The definer function** is a privileged path past RLS. Mitigation: NOLOGIN role, column grants, the centre predicate inside, RLS re-read after, review focus, constraints spec.
- **Production role provisioning** (`bts_customer_search` needs BYPASSRLS, which only a superuser can grant). Mitigation: it joins the production checklist open question with `bts_identity_writer`; the migration refuses to run without it.
- **NFR-1 on smaller hardware.** Mitigation: the pg performance spec on generated volume with other centres present; the ranking CTEs are bounded by 90 days of bookings.
- **Merge is final** (Q2). Mitigation: preview with counts, confirm interaction, audit with every moved id count; a whole-centre snapshot restore exists for disasters (XC-6).
- **Parallel booking work.** This card edits booking files (`eligibility.service.ts`, the availability DTO enum, two new booking files, the depcruise rule). Mitigation: it runs after customer-booking is done; the edits are additive.
- **Seed reruns against QE data.** Mitigation: the seed restores the merged and blocked fixtures; QE cleans up.

## 15. Questions for the owner

1. **Only opening the card (and every support read) is logged as a view of personal data; staff searching and the staff list are not.** XC-16 says "every staff view"; logging every keystroke's results would write thousands of rows a day per centre and hide the card opens that matter. **Recommendation:** yes, as designed: search shows the minimum to pick a person, the card is the view.
2. **A merge cannot be undone in the app.** The dialog shows exactly what moves before the confirm; a wrong merge is fixed by hand (a new desk profile, bookings moved by reception) or, in a disaster, by restoring the centre's snapshot. **Recommendation:** accept for v1; an undo would need every later card's merge step to be reversible, which credit and passes cannot promise.

### 15.1 Architect's calls (recorded, overrulable)
1. Search and list are POST with the query in the body: no personal data or QR token in URLs, ingress logs or history.
2. Search runs in a SECURITY DEFINER function owned by a NOLOGIN BYPASSRLS role that applies the centre filter itself, because forced RLS keeps `LIKE` out of index conditions (measured, §5.1).
3. Matching: tokens ≥ 3 anywhere in the name, 2-character tokens as a name prefix, digits ≥ 3 as a phone fragment, exact phone, e-mail, customer number and booking QR; "membership number" is the customer number.
4. Ranking: exact identifier → booking today → visit in the last 90 days (most recent first) → name; 8 results; the total.
5. Booking today and last visit are derived from bookings (Choice 57).
6. A card open is logged once per actor and profile per 5 minutes; support reads always, per profile.
7. Staff search and list are not logged (Q1).
8. Merge: staff choose, but an account profile is never merged away; two accounts are refused.
9. Merge moves mutable ownership and leaves append-only evidence on the duplicate (Choice 56).
10. Merge fills the survivor's missing phone and e-mail and carries a block; every other setting is the survivor's.
11. Overlapping memberships on merge: the one valid longer survives, the other is revoked.
12. Duplicates are same-phone pairs among live profiles; dismissals per pair.
13. Reception may merge (drawn on the reception card; ADR-0008 makes the desk confirm phone claims).
14. Reception and up block and unblock; the reason is staff-internal.
15. Manual groups are granted and revoked by the centre admin; desk-verified groups by reception and up; automatic and membership groups are not grantable.
16. Granting into a group the customer already holds renews that membership instead of adding a row.
17. Contact edit: desk profiles all fields; account profiles phone only.
18. Notes: 500 characters, 200 per profile, deleted by the author or an admin, never edited.
19. Customer audit entries hold ids, dates, enums and field names, never personal values (ADR draft E).
20. Support access starts as the platform admin's request; approval for 24, 48 or 72 h; a request lapses after 24 h.
21. Numeric customer numbers display zero-padded to 5 digits.
22. The card's quick-action row shows only flows that exist (D2).
23. The 50 000-customer volume is an opt-in seed (`npm run seed:volume`).
24. The trusted pay-later flag is the centre admin's (BKG-5 "centre admin's choice").
25. Lifting the BKG-7 limit is reception and up (BKG-7 "Staff can lift").
26. The staff-facing customer code is a new module, `src/customer-desk/`, so booking and the desk never import each other.

## 16. ADR drafts (draft, number at wiki-sync; after customer-booking's)

- **ADR-A — Customer search through a tenant-scoped definer function.** Names, phones and e-mails are matched through `app_search_fold` (lower + unaccent, IMMUTABLE) in tenant-scoped GIN trigram indexes (`btree_gin` puts `centre_id` first). Because forced RLS keeps non-leakproof `LIKE` out of index conditions, the match and ranking run in `app_customer_search`, `SECURITY DEFINER`, owned by the NOLOGIN BYPASSRLS `bts_customer_search` with column-level SELECT only; it filters every table by the transaction's `app.centre_id` (none → nothing) and returns ids, which the api re-reads under RLS. Search and list are POST, so no query reaches a URL. Ranking: exact identifier, booking today, visit in 90 days, name. NFR-1 is proven by `test/pg/customer-search-performance.e2e-spec.ts` on generated volume. Implements CUS-1, CUS-6, NFR-1; extends ADR-0010 and ADR-0018 (provisioned roles).
- **ADR-B — Profile merge: ownership moves, evidence stays.** A merge points the duplicate at a live survivor (chains flattened), refuses to merge an account profile away, fills the survivor's missing contacts, carries a block, resolves overlapping memberships by the longer validity, and moves bookings, participants, orders, watches, pending outbox rows, memberships and notes through `PROFILE_MERGE_STEPS` (`src/customer-desk/merge/profile-merge.module.ts`, one fixed list later cards extend). Append-only rows stay on the duplicate and are reached through `mergedIntoId`. E-mail is unique among unmerged profiles; the imported-history trigger permits only the booker re-point. Merges take exclusive per-profile advisory locks; every desk write takes the shared lock and re-reads the profile (409 `CUSTOMER_MERGED`). Audited with ids and counts. Implements CUS-4 and ADR-0008's desk-confirmed claim; ERD Choices 55, 56.
- **ADR-C — Personal-data views.** `PersonalDataAccess` is append-only for the runtime role. A staff card open writes one `card_view` per actor and profile per 5 minutes; every support read writes one `support_view` per profile with its grant; staff search and lists are not logged (owner Q1); the web never prefetches a card. Implements XC-16, CUS-5.
- **ADR-D — Support access (XC-20).** A platform admin requests access to one centre from the platform console (bound to their own account, a reason, lapses after 24 h); the centre admin approves for 24, 48 or 72 h, declines or revokes. `Access.staff(minRole, { support: true })` admits a `platform_admin` with 2FA and an active grant at the resolved centre, on four pinned read routes only (the route inventory enforces the list); everything else answers the unknown-route 404. Extends ADR-0016 and ADR-0030; implements platform-administration's binding note; ERD Choice 53.
- **ADR-E — Customer audit entries hold no personal values.** Audit entries about customers (contact edits, blocks, notes, memberships, merges) carry ids, dates, enums, booleans and changed field names, never names, contacts, note text or block reasons, so GDPR anonymisation leaves nothing behind in the append-only log. Clarifies ADR-0028 for customer entities; answers the centre-look open question "Audit values and personal data" for them.
- **ADR-F — The staff block is checked once, for every online path.** `OnlineStandingService.onlineBlocked` (`src/customer/online-standing.ts`) is the one check; booking eligibility calls it first (409 `BOOKING_BLOCKED`, `me.blocked.reason staff_block`), every later online sale path must call it, and no desk path does. Per centre (ERD Choice 20). Implements CUS-7.
- **ADR-G — Dev realm: two customer test users.** `test-customer-blocked` (Petr Dvořák, …107; profiles at jih and sever) and `test-customer-dup` (Tomas Cerny, …108), password = username; `.wiki/dev-environment.md` lists them and the `bts_customer_search` role. Extends ADR-0020.

## 17. Open questions

**This card closes:**
- `emailNormalized` partial unique (accounts-sign-in note): unique among unmerged profiles (§3.2); GDPR adds its own condition.
- XC-20 support access (platform-administration §11): §2.11, ADR draft D.
- `PaginatedQuery` accepts `pageSize` 0 and 1.5 (resources-opening-hours): `@IsInt()` and `@Min(1)` (T1).
- Audit values and personal data (centre-look), for customer entities: ADR draft E; other entities stay open.

**New:**
- Every online sale path (credit top-up, passes, vouchers, payments) must call `OnlineStandingService.onlineBlocked`. Owner: credit, passes-memberships-vouchers, payments.
- The reception desk booking must take `CustomerProfileLock.share` before attaching a booking to a profile. Owner: reception-calendar.
- Merge steps for credit (`profile_merge` ledger transaction), passes, membership products, benefit-card uses, attendance and `ExternalRef`. Owner: each card (§7.3).
- GDPR export and anonymisation over `mergedProfileIds`; `anonymisedAt` in the live predicate, the search function and the e-mail unique. Owner: customer-data-gdpr.
- Production provisioning of `bts_customer_search` (BYPASSRLS) and the three extensions on the managed database. Owner: hosting (with the production checklist).
- The personal-data log has no reader yet (who opened Eva's card). Owner: centre-administration (ADM-5 audit log screen).
- Support requests notify nobody: the centre admin learns of a request only on the screen or by phone. Owner: notifications.
- Student card type, card number and the expiry e-mail on the "Ověřit studenta" dialog. Owner: student-status.
- Benefit card numbers (MultiSport) as an exact search identifier, if centres want it. Owner: benefit-cards.
- Czech collation in the list order ("ch" after "h") is not applied to the folded names. Owner: design, if a centre notices.

**Reassigned:** credit 630 CZK and the pass on Eva's card → credit and passes; the ledger part of "merge keeps the ledger of both" → credit's merge step; Petr Dvořák's desk booking → reception-calendar; the hover view (`hover_view`) → reception-calendar.

## Card update for `/wiki-sync`

- **Status:** Discovery → In progress when `/team-lead` locks the plan; link the LOCKED plan doc.
- **ADRs affecting this feature:** ADR-0008, the drafts A–G once landed, plus ADR-0016, ADR-0028, ADR-0030, ADR-0041, ADR-0042.
- **Binding invariants:**
  - Customer search runs only through `app_customer_search`, whose results are re-read under RLS; no query text in URLs or logs.
  - Live profile = not merged (GDPR adds not anonymised); every lookup by e-mail, phone or account filters it.
  - An account profile is never merged away; a merge moves ownership and never updates append-only rows; every desk write takes the shared profile lock.
  - Memberships are granted only through `GroupMembershipsService` with validity from `defaultValidUntil`.
  - The staff block is checked by `OnlineStandingService` on every online path and on no desk path; the reason never reaches the customer.
  - Every card open (coalesced per 5 minutes) and every support read writes `PersonalDataAccess`; customer audit entries hold no personal values.
  - Support reads only on the four pinned routes, with an active grant and 2FA.
- **Notes (user-editable section, kept verbatim):** append one line saying that the accounts-sign-in note (claim confirmation, partial unique) and the platform-administration XC-20 note are answered by this design (§2.9, §3.2, §2.11).
