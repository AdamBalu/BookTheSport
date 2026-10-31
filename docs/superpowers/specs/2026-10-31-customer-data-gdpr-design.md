# Customer data (GDPR) — design (2026-10-31)

Card: `.wiki/features/customer-data-gdpr.md`. Effective fidelity: **strict** (card `inherit`, CLAUDE.md `VISUAL_FIDELITY: strict`). ERD: `docs/erd.md` (Approved 2026-10-29), diagram 1. Designs this one builds on and never redesigns: `2026-10-30-customers-design.md` (merge, profile lock, personal-data log, §7.4 seams; "customers §n"), `2026-10-30-platform-administration-design.md` (snapshots and restore, reconciler; "platform §n"), `2026-10-29-accounts-sign-in-design.md` (shared login, onboarding), `2026-10-30-check-in-design.md`, `2026-10-31-notifications-design.md`, `2026-10-31-benefit-cards-design.md`. Every call was made by the architect without the owner and is recorded (§14.1). No question needs the owner (§14). **This design is not legal advice:** statements of law are marked as what is commonly cited, and §2.7 says plainly what a lawyer must confirm before the first live centre.

**Dependency.** Customers, customer booking, check-in, notifications and the benefit-cards api are on `main`. T1–T7 can start now. Web tasks need the gap drawings (§10.2). `centre-administration` T1 and this card's T1 both extend `AuditedEntity`; whichever lands second adds its values to the category map of the audit log (centre-administration design §3.3).

## 1. Intent, goals, non-goals

**Intent.** A customer can take a copy of what a centre holds about them and can end their relationship with that centre or with the product. Afterwards nothing identifies them, while the centre's history and figures stay exactly as they were. A centre's staff can do the same on behalf of someone who has no login, and every staff export is logged.

**In scope**
- **GDPR-1** the copy (`POST /me/data-export`) and deletion, keeping what the law requires and anonymising the rest.
- **GDPR-4** deletion per centre; the shared login goes when no profile is left or on "delete everywhere".
- **GDPR-2** automatic anonymisation after the centre's period (default 36 months).
- **XC-16** the part still missing: staff exports logged (views are done, §1.1).
- **XC-17** "on time": the nightly job and the document retention sweep.
- **Restore and erasure** (open question from platform-administration): erasures survive a restore (§2.8).

**Out of scope (owner card)**
- Reading the log: the audit log screen [centre-administration, ADM-5].
- Receipts, invoices and their retention dates [payments]; binding notes in §7.3.
- Credit and pass blockers [credit, passes-memberships-vouchers]: a step each (§7.1).
- Import of anonymised data and `ExternalRef` erasure [the import card]: binding notes in §7.4.
- E-mailing the copy or a deletion confirmation: the copy is a direct download and nothing promises a mail.
- Mobile screens (the client regenerates in `verify`).
- The GDPR processing contract text between operator and centre (legal input; XC-17, spec §11 item 10).

### 1.1 Already met: not in the tasks

| Requirement | Evidence on `main` |
|---|---|
| **GDPR-3** terms and privacy at sign-up, marketing separate and optional | `CreateMyProfileDto.acceptTerms` (`@IsIn([true])`) and `marketingConsent` in `api/src/customer/me.dto.ts`; `ConsentService.recordSignUp` writes terms, privacy and marketing records with `termsVersion`; `web/src/features/account/ProfileCompleteForm.tsx`; `PUT /me/consents/marketing` with `useMarketingSetting.ts`. |
| **XC-16** staff views logged | `PersonalDataAccessService`: `card_view`, `hover_view`, `booking_view` coalesced per 5 min, every `support_view` (ADR-0061, ADR-0062). |
| **XC-3** no other centre's data | Forced RLS on every tenant table; the export runs in one centre's tenant transaction (§6). |
| Audit entries about customers hold no personal values | ADR-0063. So the append-only log needs no anonymisation for customer entities. |
| Outbox payloads hold no personal data | `src/notifications/outbox.ts` types them to ids, instants and minor amounts; the address is read at send time, a null e-mail ends `skipped` / `no_address` (notifications design §2). T2's canary scan proves it. |
| Merged profiles reachable | `mergedProfileIds` in `api/src/customer/merged-profiles.ts` (customers §7.4). |

## 2. Domain model

### 2.1 Where personal data lives, and what happens to it

This table is `PERSONAL_DATA_MAP` (`src/customer-data/personal-data-map.ts`, pure). T2's catalog spec fails when a tenant table with a foreign key to `customer_profile`, `customer_person` or `identity_user_account`, or a `*_profile_id` column, is not listed, so a later card cannot forget its table.

| Store | Personal content | Copy | Erasure of a profile |
|---|---|---|---|
| `customer_profile` (+ merged duplicates) | e-mail, phones, number, language, preferences, block with reason | yes | **Anonymised in place** (§2.2) |
| `customer_person` | names, date of birth, folded search keys | yes | **Overwritten** with the fixed label, DOB null; the trigger refolds the keys |
| `customer_note` | staff's free text, soft-deleted rows too | yes, soft-deleted too | **Hard-deleted**, soft-deleted rows included (their text is still there) |
| `pricing_group_membership` | status (e.g. student) and validity | yes | **Hard-deleted.** Line prices keep the group id; nothing references the membership |
| `customer_consent` | none beyond the link | yes | **Kept**, append-only. Proof that consent existed; identifies nobody once the profile is anonymised |
| `customer_duplicate_dismissal` | pair of profile ids | no (staff's working note, no data of its own) | **Hard-deleted** |
| `booking`, `booking_participant` | who booked and when | yes | **Kept**, booker and person stay, now anonymous. `updated_by` of the customer's account cleared |
| `booking_event` | customer's account as actor | yes, without staff identity | **Kept.** `actor_account_id` of customer rows nulled through a definer function, because the table is append-only (§3.3) |
| `booking_watch` | interest in a day | yes | **Hard-deleted**, soft-deleted rows included |
| `checkin_attendance` | visits | yes | **Kept**, through the anonymised person. Check-in statistics and benefit statements stay true |
| `benefit_card_use` | cards per booking, no numbers | yes | **Kept**: the provider's statement must still reconcile |
| `sales_order`, `sales_order_line`, `sales_order_due_part` | amounts; labels are catalogue names | yes | **Kept unchanged** (§2.7); `updated_by` of the customer's account cleared |
| `notification_outbox` | recipient link; ids only | kind, status, time, never a body | **Kept.** Pending rows end `no_address` when the worker reaches them |
| `document` + bytes | subject's files | metadata and bytes | Row and bytes deleted unless `retainUntil` is in the future; retained ones are removed by the sweep when it passes (§2.7) |
| `audit_personal_data_access` | who viewed the profile id | when and kind; actor as a category, never a staff name | **Kept**, append-only; the id now resolves to no one |
| `audit_log_entry` | none for customers (ADR-0063) | no | **Kept**; one `CustomerErasure` entry added per profile |
| `identity_user_account` | e-mail, names, subject | yes, self-service only | Stripped, then hard-deleted, or kept as a nameless anchor (§2.4) |
| Keycloak user | e-mail, password, name, OTP | through the token's fields | **Deleted** when no profile is left or on "everywhere" |
| Snapshot archives | everything, encrypted | no | Age out in 30 days (ADR-0034); a restore re-applies erasures (§2.8) |
| Database backups | everything | no | Age out per hosting's retention (§2.7, hosting) |
| Logs | none (NFR-11) | no | Nothing |
| `centre_support_grant.reason` | free text from support, could name someone | no | Not linked to a profile; out of reach by design, recorded as an open question |

Keycloak has no event store in this realm (`keycloak/realm-export.json` does not set `eventsEnabled`), so deleting the user leaves no login history there. T4 re-checks this on the production checklist.

### 2.2 The anonymised profile (architect's call 1)

Same row, same id, every reference keeps working. Set in one update, for the survivor and every merged duplicate:
- `emailNormalized`, `phoneE164`, `phoneRaw`, `userAccountId`, `preferredPickMode`, `bookingLimitLiftedAt`, `lastActivityAt`, `blockedAt`, `blockReason`, `blockedByStaffId`, `updatedBy` → null.
- `trustedPayLater`, `reminderEmails` → false. `language` → the centre's default.
- `customerNumber` → `anon-<profile id>` (a number can identify a person in the source system).
- `anonymisedAt` = `deletedAt` = now. **The two are set together, enforced by a CHECK.** `app_customer_search` and the `customer_profile_not_live` index already skip `deleted_at IS NOT NULL`, so the 300-line function needs no re-creation. An e-mail unique change is not needed either: the address is null, and `customer_profile_email_live` ignores nulls. This supersedes the plan in customers §7.4.

The `Person` row takes a **fixed label as its name**, in the centre's default language (`ANONYMISED_NAME`, an exhaustive `Record<Language, …>`): cs `Anonymizovaný` `profil`, en `Anonymised` `profile`. Every reader of a booker's name (calendar, hover, booking panel, history, arrivals, the card) keeps working with no change and no null case. It is not personal data. *Why not a null name:* every read path and the web would each need a fallback, and the first one forgotten shows an empty cell in a money view. *Why "profil":* the drawn "Anonymizovaný zákazník" is grammatically masculine; the owner's rule is gender-neutral copy (D1).

`LIVE_PROFILE` gains `anonymisedAt: null`. `CustomerProfileLock.readLive` answers 409 `CUSTOMER_ANONYMISED` after its merged check, so every desk write stops. One deliberate exception: **`CheckInService` may still resolve an ended booking of an anonymised profile** (`share` gains `{ allowAnonymised: true }`, used only there). Otherwise a benefit booking unresolved at the moment of erasure would sit in "Karty k dořešení" forever (§13.7).

A profile cannot be un-anonymised. Coming back means a new sign-up and a new profile.

### 2.3 Erasing one centre's profile: rules

`ProfileErasureService.erase(tx, profileId, mode)`, in one transaction:
1. Ids = the survivor plus `mergedProfileIds`. A merged id itself → 409 `CUSTOMER_MERGED`.
2. `CustomerProfileLock.exclusive` on all, then `SELECT … FOR UPDATE` on the survivor: the row lock is what `BookingsService.hold` already takes, so a hold either commits first (and is counted as a blocker) or waits and then finds the profile anonymised (`assertCanBook` → 404 `PROFILE_NOT_FOUND`, T1).
3. Already anonymised → no-op, so a retry is safe.
4. Blockers (§2.3.1).
5. Steps in order (§7.1), then the `CustomerErasure` audit entries, then deletable documents' rows.
6. **After commit:** the documents' bytes (best effort, logged by id), and the login rule (§2.4).

#### 2.3.1 Blockers

| Mode | Upcoming booking | Debt (`SETTLEMENT.owedPastDue` > 0) |
|---|---|---|
| Customer, self-service | Refused: 409 `ERASURE_BLOCKED [upcoming_booking]` | Refused: 409 `ERASURE_BLOCKED [debt]` |
| Centre admin, for the customer | Refused | Allowed with `acceptDebt: true`, else 409 `ERASURE_BLOCKED [debt]` |
| Nightly job | Cannot occur (activity would not be old) | Not a blocker (§2.7 point 5) |
| Resume after a "delete everywhere" started, restore re-apply | Not checked: the request was accepted, or already done once | Not checked |

- **Upcoming** = `held`, `confirmed_*` or `checked_in` with `endsAt > now`. Cancelling is the customer's own act under the centre's rules, with fees and refunds: an erasure must not cancel anything or move money silently. The dialog lists them and links to "Moje rezervace".
- **Debt** is why the customer cannot self-serve: the centre may need that record to claim it (§2.7). They are told to talk to reception. The admin decides: waive the fee (existing `fee_waived`) or anonymise with the debt left as an anonymous figure.
- **An ordinary blocked customer may delete** (§13.6).

### 2.4 Several centres, and the shared login (GDPR-4)

The login exists once, in Keycloak and in the `UserAccount` mirror, and has a profile per centre.

- **"Smazat účet v tomto centru"** erases this centre's profile only. The Sever profile, its bookings and the login are untouched. If no linked profile is left anywhere, the login goes too.
- **"Smazat všude"** runs the blocker check at **every** centre first and changes nothing if any refuses (the answer lists the centres' names). Then every profile, then the login.
- **The job** erases one centre's profile; if it was the last, the login follows, exactly as for the first case. A customer who signs in at Sever but stopped visiting Jih loses only the Jih profile, because a sign-in counts as activity only at the host's centre.

**Finding the other centres.** `bts_app` sees one centre under RLS. `app_account_erasure_state(account)` (§3.3) answers the centre ids with a linked profile, and whether an active or any staff membership exists.

**When the login stays:**
| Situation | Outcome |
|---|---|
| Active staff membership anywhere | Customer profiles erased, login kept, answered `loginKept: staff`. A centre must deactivate them first. |
| Realm role `platform_admin` | Customer profiles erased, login kept, answered `loginKept: platform_admin` (read through the admin API before anything changes). |
| Only deactivated memberships | Login removed; mirror kept as a **nameless anchor** (below). Closes "GDPR delete vs staff memberships". |

**The login's removal is a resumable state machine** on the mirror (`UserAccount.erasureRequestedAt`, `erasedAt`), because it spans Keycloak and several transactions and a crash must not leave a half-deleted person:

1. **Requested** (`erasureRequestedAt`, own step). From now on `app_sync_user_account` refuses this subject (409 `ACCOUNT_ERASURE_PENDING`), so a still-valid access token (lifespan 1800 s) can neither re-create the mirror nor onboard again.
2. **Profiles erased**, one `TenantDb.run` per centre.
3. **Stripped:** `email = deleted+<id>@invalid` (ADR-0049's form), names null. Done **before** the Keycloak delete, so the e-mail is free the moment someone can register it again. The subject stays, so stale tokens are still refused.
4. **Keycloak user deleted** (Keycloak's own user-not-found counts as done; any other 404 or a failure → the step stays pending).
5. **`erasedAt`** set.
6. **After 24 h** (longer than any token): `DELETE`; an FK from a deactivated `StaffMember` (`Restrict`) makes the function keep the row with `keycloak_subject = deleted:<id>` instead. Every other reference is `SetNull` and clears itself.

`AccountErasureFinishTask` (hourly) resumes any account between 1 and 5 and performs 6. A request that hits a Keycloak outage answers 200 with `pending: true`: the profiles are already gone, and the copy says so honestly (§10).

**The anchor** keeps staff history readable. `shortStaffName` already answers null for null names; the staff list shows "Smazaný účet" (`StaffMapper`, the tombstone e-mail is never shown). The reconciler skips accounts with `erasureRequestedAt` set, or it would call Keycloak for a deleted user on every run.

### 2.5 The copy (GDPR-1, architect's call 2)

A **direct download**: `POST /me/data-export` answers `application/json` with `Content-Disposition: attachment; filename="bookthesport-data-<slug>.json"`, `Cache-Control: no-store`. No job, no stored file, no link and no e-mail, so there is no second copy to retain or erase. `DocumentKind.data_export` stays unused. One centre per file (XC-3); the dialog tells a multi-centre customer to download at each centre.

```json
{ "format": "bookthesport.personal-data/1", "generatedAt": "…", "centre": { "name": "…", "slug": "…" },
  "account": { "email": "…", "firstName": "…", "lastName": "…", "emailVerified": true, "createdAt": "…" },
  "profiles": [], "people": [], "consents": [], "groupMemberships": [], "notes": [], "bookings": [],
  "orders": [], "attendance": [], "benefitCards": [], "watches": [], "notifications": [], "documents": [],
  "accessLog": [] }
```

- `account` comes from the token and the mirror, with no admin-API call, so the export never fails because Keycloak is down. Staff's export has `account: null`: the login is not the centre's.
- `profiles` covers the survivor and merged duplicates; every other section follows.
- `bookings[].lines` and `events` (kind, statuses, time, `actorKind`, strike), with activity and court names. Other people are never included: no staff identity anywhere.
- `notes` and the block reason **are included** (architect's call 3). They are data about the person. The note dialog gains a caption so staff know (`Zákazník si může své údaje vyžádat`, D4).
- `documents[].contentBase64` holds the bytes of the subject's files, read outside the database step (none exist before Payments, so the route carries no real size today; Payments re-checks it).
- `accessLog`: `{ at, kind, actor: 'staff' | 'support' | 'you' }`. Commonly cited CJEU case law (C-579/21) gives a data subject the dates and purposes of access but not the employees' identities; a category follows that. For a lawyer to confirm (§2.7).
- It writes one `PersonalDataAccess` of kind `export` with **`actorAccountId` null** for self-service. A row with the customer's account id would link the anonymised profile to the live login after a per-centre deletion, and the table is append-only.

**Staff, for one customer:** `POST /customers/:customerId/data-export`, Export permission. Same file, `account: null`. A walk-in has no login, so this is the only way they can get a copy.

**Staff, the list:** `POST /customers/export`, Export permission. CSV (UTF-8 BOM, `;`, the cell guard shared with the benefit report), filter by group only: customer number, first name, last name, e-mail, phone, language, groups valid today, current marketing consent, created. It writes one `PersonalDataAccess` kind `export` per exported profile (`createMany` in batches of 5 000, the same transaction) and one `AuditLogEntry` `CustomerExport` `{ format, groupId, rowCount }`, which is the row the audit log shows. Per-profile rows are what lets anyone answer "who exported my data"; the screen shows the one summary row (centre-administration design §2.2).

### 2.6 Inactivity (GDPR-2, architect's call 4)

`CentreSettings.anonymiseAfterMonths`, default 36, allowed 12–120. The UI offers 12, 24, 36, 48, 60, 84, 120.

**Last activity** = the latest of:
- `CustomerProfile.createdAt`;
- `CustomerProfile.lastActivityAt`: **only** what bookings cannot say: the latest sign-in here (written by `GET /me`, at most once per centre-local day) and, for imported profiles, the source's last visit (XC-27). Choice 57 stays: bookings are never mirrored;
- `endsAt` of any booking of the profile that was not an expired hold (a cancelled booking is still dealing with the centre);
- `checkedInAt` of any attendance.

Cutoff = centre-local today minus N calendar months. `inactiveProfilesWhere` is one parameterised SQL fragment in `src/customer-data/retention/inactivity.ts`, used by the job, the impact count and the settings answer, so the number shown is the number processed.

**The nightly job** `CustomerAnonymiseTask` (ADR-0057, skips suspended centres, catches up on reactivation): per centre, up to 200 profiles per `TenantDb.run`, each batch re-checking the fragment under the locks; after each commit the login rule. Logs counts only. Then the document sweep.

**Shortening the period is irreversible for whoever crosses it** (XC-26 spirit). The field is a dropdown with per-field autosave, but a shorter value with `affected > 0` first opens a dialog: "Anonymizuje se 612 zákazníků při příštím běhu. Nelze to vrátit." Extending saves directly. Audited with old and new values on `CentreSettings`.

### 2.7 What is kept, why, and what is legally uncertain

**The design's main point: after anonymisation the retained money rows hold no personal data, so keeping them forever conflicts with nothing.** Order, lines, due parts, bookings, attendance and benefit uses stay untouched. Totals, debts, benefit reports and the future ledger reconcile exactly as before; T2 asserts this by comparing every figure before and after. The legal retention question only bites on documents that *print* a name.

| # | Position | How sure | Design / recommendation |
|---|---|---|---|
| 1 | GDPR Art. 17(3)(b) and (e): erasure does not apply where processing is needed for a legal obligation or for legal claims. | Text of the regulation | The basis for all of the below. |
| 2 | Czech accounting records: commonly cited as **5 years** (Act 563/1991, §31–32) from the end of the period they concern; VAT tax documents as **10 years** (Act 235/2004, §35). | Recalled, **not verified by a lawyer**. Slovak centres (`sever`, EUR) have their own law, **not checked**. Whether typical centres are VAT payers is already an open question. | P1 has no such documents at all: no receipt or invoice exists before Payments. **Recommendation for Payments:** set `Document.retainUntil` per centre to the end of the 10th calendar year as the safe default until an accountant narrows it, and take the value from a table per country, not a constant. |
| 3 | An invoice carries the buyer's name, and an issued tax document must stay as issued. | Reasonably sure of the principle, not of the detail | **The ERD's "the name is anonymised" for `BillingDocument` cannot hold for an issued invoice.** Binding for Payments: a retained invoice stays unaltered until `retainUntil`, marked with its anonymised subject; receipts print no customer name where the law does not need one. The sweep removes it when retention ends. |
| 4 | Whether a plain order row without a document is an "accounting record". | **Uncertain** | Moot here: it holds no name after anonymisation, so it stays either way. |
| 5 | A debt after anonymisation: the claim can no longer be pursued against a person. The general limitation period is commonly cited as 3 years (Civil Code 89/2012, §629). | Recalled, **not verified** | The job does **not** skip debtors: a period shorter than the claim is the centre's choice and the debt figure remains. Skipping them would keep people's data indefinitely on a stale fee. Self-service is refused and the admin decides (§2.3.1). A lawyer should confirm. |
| 6 | Is this anonymisation in the legal sense? A court, a time and a price at a small centre could be re-identified by someone holding other records. | **Uncertain**: the legal test is strict | Recommendation: treat as effectively anonymised, but have a lawyer confirm. No technical change proposed; coarsening history would break BKG-7 and the figures. |
| 7 | Backups and snapshots keep erased data until they age out. | Common practice is "beyond use until overwritten"; **not settled** | 30 days for snapshots (ADR-0034), database backups per hosting. Restore re-applies erasures (§2.8). The privacy notice must say so (centre's own text; the template belongs to the contract). |
| 8 | Who is controller of the shared login? Spec GDPR-4 makes each centre controller of its profile. Nobody is named for the login. | **Uncertain** | Recommendation: the operator, stated in the processing contract (XC-17). Nothing in the build depends on it. |
| 9 | How long to keep the personal-data access log. | **Uncertain** | Keep; it holds ids of anonymised profiles only. Purging an append-only table is a later decision. |
| 10 | Who answers a request within the legal period (commonly cited: one month, Art. 12(3)). | Text of the regulation | Self-service is immediate; a refused or walk-in request is the centre's duty through the admin route. |

### 2.8 Restore (open question "Restore and GDPR", architect's call 5)

A restore brings erased people back from the archive. The fix uses what survives a restore: `audit_log_entry` is append-only and never deleted (ADR-0034), so **the `CustomerErasure` entries are the erasure log**, with `entityId` = the profile id and no new table.

After `RestoreService` commits pass 2, before the job reports `completed`, while the centre is still suspended:
1. `ErasureReapplyService.reapply(centreId)`: every profile named by an entry and not anonymised → `erase` in `resume` mode, batched, with `actorKind system`, without writing a second entry.
2. Accounts `remapAccounts` inserted for this restore: `KeycloakUserReader.findUser(subject)` null → run the login machine's strip and mark steps, so a restored mirror of a deleted user is removed like any other. **Never** re-created as a holder of its e-mail.
3. A failure marks the restore failed with `ERASURE_REAPPLY_FAILED` and the centre stays suspended: it is never reactivated with resurrected people. The admin re-runs the restore.

**Limit, stated plainly:** a restore into an *absent* centre (database lost too) has no later log, so erasures after that snapshot cannot be re-applied.

## 3. Schema delta and ERD delta

No new tables, so no new RLS surface. Tenant columns inherit each table's forced RLS; `identity_user_account` stays platform-level.

### 3.1 Prisma
- `CustomerProfile`: `lastActivityAt DateTime? @map("last_activity_at") @db.Timestamptz(3)`, `anonymisedAt DateTime? @map("anonymised_at") @db.Timestamptz(3)`.
- `CentreSettings`: `anonymiseAfterMonths Int @default(36) @map("anonymise_after_months")`.
- `UserAccount`: `erasureRequestedAt DateTime? @map("erasure_requested_at") @db.Timestamptz(3)`, `erasedAt DateTime? @map("erased_at") @db.Timestamptz(3)`.
- No new enum value in the database. New DTO enums only.

### 3.2 Migration
`*_customer_data` (`npm run migrations-generate --name=customer_data`; PowerShell: `npx prisma migrate dev --create-only --name customer_data`), plus hand-SQL in the same migration:
- CHECK `customer_profile_anonymised`: `(anonymised_at IS NULL) = (deleted_at IS NULL) AND (anonymised_at IS NULL OR (email_normalized IS NULL AND phone_e164 IS NULL AND phone_raw IS NULL AND user_account_id IS NULL AND blocked_at IS NULL AND block_reason IS NULL AND blocked_by_staff_id IS NULL))`. The database itself refuses a half-anonymised profile.
- CHECK `centre_settings_anonymise_range`: `anonymise_after_months BETWEEN 12 AND 120`.
- CHECK `identity_user_account_erasure`: `erased_at IS NULL OR erasure_requested_at IS NOT NULL`.
- Preflight for role `bts_customer_erasure`, and the functions and grants of §3.3.
- Risk: additive. No profile has `deleted_at` set today (T1 asserts it in the migration, raising otherwise). Production provisions the role before deploying, as `bts_customer_search` (hosting line, §16). Old snapshots stop being restorable after any migration (fingerprint, ADR-0034), as always.
- `api/test/customer-desk/customer-constraints.e2e-spec.ts` gains a violating statement per constraint.

### 3.3 Definer functions (the only new privileges; the ADR-0018 / ADR-0059 pattern)

**New role** `bts_customer_erasure`, NOLOGIN BYPASSRLS, provisioned in `docker/postgres/init/01-roles.sql`, `api/test/pglite-db.ts` and `api/test/config/pg-global-setup.ts`. *Why not `bts_customer_search`:* a search role must never be able to update anything.

| Function | Owner | Does | Grants it needs |
|---|---|---|---|
| `app_account_erasure_state(p_account uuid) RETURNS TABLE (centre_ids uuid[], active_staff boolean)` | `bts_customer_erasure` | The centres with a live linked profile, and any active membership. Only this account's rows. | `SELECT (centre_id, user_account_id, anonymised_at, merged_into_id)` on `customer_profile`; `SELECT (user_account_id, deactivated_at, deleted_at)` on `identity_staff_member` |
| `app_detach_customer_booking_events(p_profile_ids uuid[]) RETURNS integer` | `bts_customer_erasure` | Nulls `actor_account_id` where `actor_kind = 'customer'`, for bookings of these profiles, **filtered by `app.centre_id`** (unset → nothing). Staff rows are never touched. | `SELECT (id, centre_id, booker_profile_id)` on `booking`; `SELECT (centre_id, booking_id, actor_kind)` and `UPDATE (actor_account_id)` on `booking_event` |
| `app_account_erasure(p_account uuid, p_step text) RETURNS void` | `bts_identity_writer` | `request`, `strip`, `erased`, `remove` of §2.4. `remove` refuses unless `erased_at` is at least 24 h old; catches `foreign_key_violation` and keeps the anchor. Unknown step raises. | `GRANT DELETE ON identity_user_account TO bts_identity_writer` |
| `app_sync_user_account` (re-created, body verbatim plus a first check) | `bts_identity_writer` | A subject with `erasure_requested_at` set raises SQLSTATE `BTS01`, mapped to 409 `ACCOUNT_ERASURE_PENDING` in `UserAccountService.syncIdentity`. | none |

All: `SECURITY DEFINER`, `SET search_path = pg_catalog, public, pg_temp`, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO bts_app, bts_platform`. `bts_app` keeps no UPDATE on `booking_event`, `customer_consent`, `audit_*`; T1's spec asserts it.

### 3.4 ERD fragments (`api-dev` lands them with the schema, T1)

Diagram 1:
```mermaid
  UserAccount {
    uuid id PK
    string keycloakSubject UK "deleted:<id> on a nameless anchor"
    string email UK "deleted+<id>@invalid once stripped"
    string firstName
    string lastName
    timestamptz erasureRequestedAt "nullable; sign-ins refused from here"
    timestamptz erasedAt "nullable; removed 24 h later unless a deactivated membership holds it"
  }
```
`CentreSettings`: `int anonymiseAfterMonths "default 36; 12–120"` (drop "pending"). `CustomerProfile`: `timestamptz lastActivityAt "last sign-in here or the source's last visit; bookings are not mirrored"`, `timestamptz anonymisedAt "set with deletedAt; contacts null"` (drop "pending").

**Entities rows** (replace the text):
- `UserAccount`: "…Hard-deleted 24 h after its Keycloak user is gone; a deactivated staff membership keeps it as a nameless anchor (Choice 83). Profiles then SetNull."
- `CustomerProfile`: add "An anonymised profile keeps its row and id, with a fixed label as the person's name and every contact and link null." Keep the rest.
- `BillingDocument`: "Kept through GDPR anonymisation. An issued invoice stays as issued until `retainUntil` (customer-data-gdpr design §2.7); pending: payments." (replaces "the name is anonymised").

**Design choices to append** (renumber at landing):
81. **Anonymisation in place with a fixed label, `anonymisedAt` set with `deletedAt`.** Alternative: null names, or a tombstone table. Why: every reader of a name, the search function and the e-mail unique keep working with no change, and a CHECK refuses a half-done row.
82. **`lastActivityAt` holds only what bookings cannot say** (last sign-in here, the source's last visit); activity is otherwise derived. Alternative: maintain it on every booking write. Why: Choice 57 stands, and import needs the column anyway.
83. **A deactivated staff membership keeps the account as a nameless anchor.** Alternative: `StaffMember.userAccountId` nullable. Why: every staff history read stays valid with no null handling; a stripped row holds no personal data.
84. **The copy is a direct download, never a stored `Document`.** Alternative: a job with a link. Why: no second copy to retain or erase; `DocumentKind.data_export` stays unused.
85. **`CustomerErasure` audit entries are the erasure log a restore re-applies.** Alternative: a new table. Why: the table is append-only and already survives a restore.

`Last updated: <date> — customer-data-gdpr`.

## 4. API contract

**Placement (architect's call 6):** a new domain module `src/customer-data/`: `personal-data-map.ts`, `personal-data.port.ts`, `personal-data-steps.module.ts`, `steps/customer-personal-data.ts`, `export/`, `erasure/`, `retention/`, `cron/`. Self-service routes are `@Controller(ME_TAG)` in `me-data.controller.ts` so the URLs stay under `/me`. `src/customer-data/config.ts` holds the constants. `src/booking/personal-data/booking-personal-data.ts` is the booking step.

### 4.1 Routes

**Access:** explicit on every route; no `@Public()`; **no route declares `{ support: true }`**. Centre scope `required`. Suspended → 503 (ADR-0033). Every answer here carries `Cache-Control: no-store`.

| Verb + route | Access | Body / query | Response |
|---|---|---|---|
| `POST /me/data-export` | signed in, own profile | — | 200 `application/json` attachment; 404 `PROFILE_NOT_FOUND` |
| `GET /me/erasure-preview` | signed in | — | 200 `ErasurePreviewDto` |
| `DELETE /me/profile` | signed in, recent auth | — | 200 `ErasureResultDto` |
| `DELETE /me/account` | signed in, recent auth | — | 200 `ErasureResultDto` |
| `POST /customers/export` | reception + **Export** | `{ groupId?: uuid }` | 200 `text/csv` attachment |
| `POST /customers/:customerId/data-export` | reception + **Export** | — | 200 `application/json` attachment |
| `GET /customers/:customerId/erasure-preview` | centre_admin | — | 200 `CustomerErasurePreviewDto` |
| `POST /customers/:customerId/anonymise` | centre_admin | `{ acceptDebt: boolean }` | 200 `ErasureResultDto` |
| `GET /customer-data/retention` | centre_admin | — | 200 `RetentionDto` |
| `GET /customer-data/retention/impact` | centre_admin | `months` | 200 `RetentionImpactDto` |
| `PUT /customer-data/retention` | centre_admin | `{ anonymiseAfterMonths }` | 200 `RetentionDto` |

**Export permission:** `Access.staff(RECEPTION)` plus `assertMayExport(staff)` (`src/auth/authorization/staff-permissions.ts`, new): centre admin or `canExport`, else 403 `FORBIDDEN`. In the service, as refunds are (`reception-bookings.service.ts`).

**Recent auth (architect's call 7):** `DELETE /me/*` require `authTime` within the last 15 minutes, else 403 `REAUTH_REQUIRED`. A session left open on a shared computer must not delete a person irreversibly. A password-grant token carries no `auth_time`, so it is always refused (T4's evidence accounts for that).

**Manual transactions:** single-customer exports, the self-service preview and both self-service deletes, and the staff anonymise, are `@ManualTenantTransaction()`: file reads and Keycloak calls run between database steps (ADR-0021). `POST /customers/export` (no file or Keycloak call) and the settings routes use the request transaction.

### 4.2 DTOs
Whitelisted, `forbidNonWhitelisted`; ids `ParseUUIDPipe` / `IsUUID`.
- **`ErasurePreviewDto`** `{ reauthRequired: boolean, centres: ErasureCentreDto[], loginAfterThisCentre: LoginOutcomeEnum, loginAfterEverywhere: LoginOutcomeEnum }`. `centres` lists this centre first, then each other centre with a linked profile. **`ErasureCentreDto`** `{ centreName, current: boolean, upcomingBookings: int, debtMinor: int, currency, blockers: ErasureBlockerEnum[] }`. Only the caller's own counts; no other centre's booking details.
- **`ErasureBlockerEnum`** `upcoming_booking | debt`. **`LoginOutcomeEnum`** `removed | kept_other_profiles | kept_staff | kept_platform_admin`.
- **`ErasureResultDto`** `{ loginRemoved: boolean, loginOutcome: LoginOutcomeEnum, pending: boolean }`; `pending`: the login's removal is finishing in the background.
- **`CustomerErasurePreviewDto`** `{ upcomingBookings: int, debtMinor: int, currency, blockers: ErasureBlockerEnum[], mergedProfiles: int, hasLogin: boolean, loginOutcome: LoginOutcomeEnum }`.
- **`AnonymiseCustomerDto`** `{ acceptDebt: boolean }`. **`CustomerExportDto`** `{ groupId?: uuid }`.
- **`RetentionDto`** `{ anonymiseAfterMonths: int, nextRunCount: int }`. **`SaveRetentionDto`** `{ anonymiseAfterMonths: int 12–120 }`. **`RetentionImpactQuery`** `months` int 12–120. **`RetentionImpactDto`** `{ months, affected }`.
- **`CustomerCardDto`** gains `anonymisedAt: Date | null`. **`StaffMemberDto`** gains `accountErased: boolean`, with `email` null when true.

**Positional details** (ADR-0014): `ERASURE_BLOCKED [centreName, blocker]`, repeated by pair.

**New `ErrorCode` values** (T1; cs + en owned by the web tasks): `CUSTOMER_ANONYMISED`, `ERASURE_BLOCKED`, `REAUTH_REQUIRED`, `ACCOUNT_ERASURE_PENDING`. Reused: `CUSTOMER_MERGED`, `PROFILE_NOT_FOUND`, `FORBIDDEN`, `IDENTITY_UNAVAILABLE`, `VALIDATION_FAILED`, `NOT_FOUND`.

**Mappers:** `ErasureMapper.toPreview(rows, extra)`, `RetentionMapper.toDto(row, extra: { nextRunCount })`, `CustomerCsvMapper.toRows(rows, extra: { groups, marketing })`. **Export sections are built by the steps** and never returned through a Swagger DTO; the format is pinned by a spec.

**Client impact:** web `npm run generate-api`; mobile regenerates in `verify`.

### 4.3 Query budget
- Erasure: a fixed number of statements, independent of booking count (all `updateMany` / `deleteMany`). Budget ≤ 500 ms at 2 000 bookings on one profile.
- Export: fixed reads per section; ≤ 1 s at 2 000 bookings.
- Inactivity count: one statement; p95 ≤ 500 ms at 50 000 profiles with `api/prisma/seed/volume.ts`, measured in T5 (bookings through the existing `(centre_id, booker_profile_id, starts_at)` index).
- List export: ≤ 30 s at 50 000 profiles, measured in T3.

## 5. Business rules per service

### 5.1 `ProfileErasureService` (T2)
```ts
erase(tx, profileId, mode: ErasureMode, now): Promise<ErasedProfile | null> // null: already anonymised
preview(tx, profileId, now): Promise<ErasurePreview>
type ErasureMode = { kind: 'customer' } | { kind: 'staff'; acceptDebt: boolean } | { kind: 'inactivity' } | { kind: 'resume' }
interface ErasedProfile { accountId: string | null; storageKeys: string[]; profileIds: string[] }
```
The audit trigger is `customer`, `staff`, `inactivity` or `everywhere`; never a name. Actor: `AuditService.recordAs(tx, centreId, change, actorKind)` (new, for `customer` and `system`, `actorAccountId` always null). The staff path uses `record`.

### 5.2 `AccountErasureService` (T4)
```ts
eraseCentre(user): Promise<ErasureResultDto>
eraseEverywhere(user): Promise<ErasureResultDto>
afterProfileErased(step: AccountStep, accountId: string): Promise<LoginOutcomeEnum>  // job, staff, restore
resume(step: AccountStep, accountId: string): Promise<void>                          // the hourly task
```
`step` is `TenantDb.run(centre)` from a request and `PlatformDb.run` from the task, the same seam as `UserAccountService.releaseStaleEmail`. Order per §2.4; the Keycloak step is `KeycloakUserEraser` (below). Protected-role check first; a Keycloak failure before step 1 → 503 `IDENTITY_UNAVAILABLE` and nothing changed; after step 1 → `pending: true`.

**`KeycloakUserEraser`** (`src/apis/keycloak-admin/keycloak-user.eraser.ts`): `isProtected(subject)` (`role-mappings/realm/composite` holds `platform_admin`), `delete(subject)` (`DELETE /users/{id}`; own user-not-found → done). Nothing else: `src/customer-data/` reaches Keycloak only through it (§8). T4's probe confirms `bookthesport-api-admin` may delete; if v2 permissions refuse, the fix is the realm, recorded in `.wiki/dev-environment.md`.

### 5.3 Export (`PersonalDataExportService`, T3)
Reads rows in one tenant step, then the bytes outside it, then writes the access row and, for staff, the audit entry in a second step. **Soft-deleted rows are in the copy:** the soft-delete extension prepends `deletedAt: null` to reads, so these sections read with an explicit `deletedAt` override or raw SQL (ADR-0041 is about live reads; the copy is the documented exception), with a test.

### 5.4 Retention and the job (T5)
`RetentionService.save` takes `ConfigScope.lock()` and audits `CentreSettings`; an unchanged value writes nothing. The job per §2.6. **Document sweep:** `Document` with `retainUntil < today`, sensitivity `personal` or `special_category`, whose subject is anonymised: row, then bytes. Binding for Payments: a `BillingDocument` referencing it needs handling there (§7.3).

### 5.5 Booking eligibility (T1)
`BookingEligibilityService.assertCanBook` re-reads the profile after the hold's row lock and answers 404 `PROFILE_NOT_FOUND` when anonymised (the existing read in `requireCaller` is before the lock).

### 5.6 Sign-in activity (T5)
`MeService.syncAndRead` updates `lastActivityAt` when the stored value is older than today's centre-local start. Only with a profile, only here.

## 6. Concurrency, tenancy and audit

- **RLS:** every read and write of a profile runs in that centre's `TenantDb.run`; "delete everywhere" is one tenant step per centre, never a platform client over customer data. The only code that sees another centre's existence is `app_account_erasure_state`, and only for the caller's own account.
- **XC-3:** a foreign `customerId` → 404 on every route (`expectForeignCentre404`). Self-service routes take no id: the profile comes from the token.
- **Races:**
  - Hold ∥ erase: §2.3 step 2.
  - Two erasures: exclusive locks; the second is a no-op.
  - Merge ∥ erase: exclusive locks on all ids; the loser answers 409.
  - Desk write ∥ erase: `share` then `readLive` → 409 `CUSTOMER_ANONYMISED`.
  - Worker ∥ erase: a mail already claimed may go out once; the next attempt finds no address. Accepted and stated.
  - Sign-in ∥ erase: the sync refusal.
  - Job ∥ a booking made in between: the fragment is re-checked under the lock.
  - Restore ∥ job: suspended centres are skipped; a data job holds the centre lock.
  - Proven on real PostgreSQL: `api/test/pg/customer-erasure-concurrency.e2e-spec.ts`.
- **Audit:** `CustomerErasure` per profile, `CustomerExport`, `CentreSettings` retention. No personal values (ADR-0063): ids, enums, counts.
- **Logs:** counts and ids only (NFR-11); `logging-pii.e2e-spec.ts` covers the new routes, the export's body above all (`LOG_BODY_ENABLED` must not capture a response).

## 7. Seams and changes to existing code

### 7.1 The steps port (`src/customer-data/personal-data.port.ts`; ADR-0060's pattern)
```ts
export const PERSONAL_DATA_STEPS = Symbol('PERSONAL_DATA_STEPS')
export interface PersonalDataInput {
  profileIds: readonly string[]   // survivor first
  personIds: readonly string[]
  accountId: string | null        // the survivor's login; null for a walk-in
  label: { firstName: string; lastName: string }
  now: Date
}
export interface PersonalDataStep {
  readonly name: string
  blockers(tx: TenantTx, input: PersonalDataInput): Promise<StepBlocker[]>
  export(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, unknown[]>>
  erase(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, number>>
}
```
Bound once in `personal-data-steps.module.ts` as a fixed array, class files only. A step injects nothing. Order: `booking`, `customer` (last, because it clears the link the others read).

- **`BookingPersonalData`:** blockers `upcoming_booking`; export bookings, lines, events, orders, due parts, attendance, benefit uses, watches, outbox; erase: delete watches, clear `updatedBy = accountId` on `booking` (excluding `origin = imported_history`, which the guard forbids and which never carries it), `booking_participant`, `sales_order`, `sales_order_line`, `sales_order_due_part`, `checkin_attendance`, `benefit_card_use`, then `app_detach_customer_booking_events`.
- **`CustomerPersonalData`:** export the rest; erase per §2.1 and §2.2.

**Binding for later cards:** credit (positive balance → blocker `credit` for self-service; ledger rows stay), passes and memberships (a step; holdings stay anonymous), payments (billing documents, §7.3), import (§7.4). Each adds its table to `PERSONAL_DATA_MAP`; the catalog spec fails until it does.

### 7.2 Changes elsewhere
- `src/customer/live-profile.ts`, `src/customer/profile-lock.ts` (§2.2), `src/booking/check-in/check-in.service.ts` (`allowAnonymised`).
- `src/customer-desk/card/*`: `anonymisedAt`; reads stay open, writes refuse through the lock.
- `src/audit/audit.service.ts`: `CustomerExport`, `CustomerErasure`, `recordAs`; `src/audit/personal-data-access.service.ts`: `recordExport(tx, profileIds, actor)`.
- `src/benefit-cards/report/visits-csv.ts` → the cell guard moves to `src/common/csv/csv-cell.ts` (jscpd).
- `src/platform/cron/staff-role-reconcile.task.ts`: `erasureRequestedAt: null` in the account query.
- `src/staff/staff.mapper.ts`: `accountErased`.
- `src/platform/snapshots/restore.service.ts`: §2.8; `remapAccounts` also returns what it inserted.
- `src/cron/customer-anonymise.ts`, `src/cron/account-erasure-finish.ts`.

### 7.3 Payments (binding)
`retainUntil` on every billing document per §2.7 row 2; a retained document's subject link stays; an invoice stays as issued; the sweep's FK from `BillingDocument` is resolved there; `BookingPersonalData`'s money rows gain no names. Copy changes then (§10.3).

### 7.4 Import (XC-27, binding)
- A profile's canonical format carries `lastActivityAt` (the source's last visit) and an optional `anonymisedAt`: a person already anonymised at the source is imported through the same label and CHECK.
- A re-run must never resurrect: an `ExternalRef` whose target has `anonymisedAt` is skipped and counted in the dry-run report. The erasure deletes the profile's `ExternalRef` rows, otherwise the source id still identifies the person (the import card's step).
- Consent imports already keep their source and date.
- `CentreSettings.anonymiseAfterMonths` is a plain import field. A first run after import uses `lastActivityAt` from the source; **the import's dry-run report shows how many profiles the next job would anonymise**, because old exports are full of long-inactive people.

## 8. Dependency-cruiser rules (`api/.dependency-cruiser.cjs`, T1)

| Rule | From | To (forbidden) |
|---|---|---|
| `keycloak-admin-only-from-staff` (widened; ADR draft C) | `^src/`, `pathNot` adds `customer-data` | `^src/apis/keycloak-admin/` |
| `customer-data-deletes-keycloak-users-only` (new) | `^src/customer-data/` | `^src/apis/keycloak-admin/`, `pathNot` `keycloak-user\.eraser\|keycloak-user\.reader\|keycloak-admin\.dto\|keycloak-admin\.module` |
| `customer-data-public-surface` (new) | `^src/(?!customer-data/\|app\.module\.ts$\|cron/\|platform/)` | `^src/customer-data/(?!(personal-data\.port\|customer-data\.module)\.ts$)` |
| `personal-data-steps-inject-nothing` (new, as `merge-steps-inject-nothing`) | `^src/(booking/personal-data\|customer-data/steps)/` | `@nestjs` |
| `personal-data-map-pure` (new) | `^src/customer-data/personal-data-map\.ts$` | `^(src/\|generated\|node_modules/@nestjs\|node_modules/@prisma)` |

`booking-public-surface` gains `personal-data/booking-personal-data`, like the merge step (`booking-merge-step-binding` is the template). Web: `features/customer-data` is isolated by `features-not-to-each-other`; the account section lives in `features/account`.

## 9. Seed (`api/prisma/seed/customer-data.seed.ts`, last in `index.ts`; T7)

Idempotent: fixed ids (`CUSTOMER_DATA_IDS` in `seed/people.ids.ts`), rewritten in full on every run, so a rerun un-erases the seeded people. Instants are relative to the run's now.

**Realm (ADR draft G):** `test-customer-erase` (password = username, subject …109), verified e-mail; via `partialImport`. "Delete everywhere" deletes the Keycloak user, so its evidence and the QE spec create a fresh user with the Keycloak admin API instead (never `test-customer`).

**jih and sever:**
- **Erika Mazalová**, `test-customer-erase`, profiles at jih and sever. Jih: 3 past bookings (one no-show with a fee, unpaid), 1 upcoming, marketing **on**, a note, a soft-deleted note, a Studenti membership, a live and a soft-deleted watch, a merged walk-in duplicate with its own person and a consent, a benefit use, an attendance row, sent and pending outbox rows, a customer-account `updated_by` on a booking. Sever: 1 upcoming booking. *Deleting the Jih profile keeps the login and Sever; refused first until the upcoming booking is cancelled and the debt handled.*
- **Karel Starý** (desk, jih): last booking 37 months ago → the job anonymises. **Marie Stálá** (desk, jih): last booking 35 months ago → untouched, marketing **off**.
- **Pavel Přihlášený** (desk profile, jih): `lastActivityAt` one month ago, last booking 40 months ago → untouched: a sign-in counts.
- **An anonymised profile** with 9 past bookings and paid-looking lines (`anonymisedAt` 2023-10-04 style, relative: 3 years ago) → the calendar and history show "Anonymizovaný profil", and `/customer-data/retention` shows `nextRunCount` 1 (Karel).
- `reception` has no Export, `reception-refund` has: already seeded (`test-reception-refund`).

## 10. Web (strict)

### 10.1 Screens

**`screen-account-profile`** → `web/src/features/account/`:
- `MyDataSection.tsx`: "Stáhnout moje data" (loading state on the button; `downloadFile` gains a POST form); the two text actions "Smazat účet v tomto centru" and "Smazat všude" in the danger style as drawn; the caption (D2).
- `DeleteAccountDialog.tsx` (`AppDialog`, per G-D1), reading `GET /me/erasure-preview`: the consequence list; other centres by name for "everywhere"; blockers with amounts from the server and a link to "Moje rezervace"; the login outcome; "Smazat" with the confirm interaction. `reauthRequired` → the first press calls `auth.signinRedirect({ prompt: 'login', state: { reopen: 'delete-…' } })` and the dialog reopens on return. Success → `signoutRedirect` to the home page with a toast; `pending` adds a line.
- A stale token's 409 `ACCOUNT_ERASURE_PENDING` on `GET /me` signs out silently.

**`screen-admin-customers`** → `web/src/features/customers/list/`:
- "Exportovat" (`canExport` only; the drawn position), `ExportButton.tsx`: exports the current group filter; text search is ignored with a caption naming that; toast with the row count.
- `RetentionCaption.tsx` (centre admin only): the drawn caption becomes "Neaktivní zákazníky anonymizujeme po [3 letech ▾]. Příští běh: 3." with `AppSelect` + `useFieldAutosave` (loader → check, X with a tooltip on failure); `ShortenRetentionDialog.tsx` per §2.6.
- The anonymised row is not listed (D3).

**`screen-reception-customer-card`** → `web/src/features/customers/card/`:
- `CardMenu.tsx`: "Stáhnout údaje zákazníka" (Export permission), "Anonymizovat zákazníka" (centre admin). `AnonymiseCustomerDialog.tsx` per G-D3, with the "Ponechat dluh bez jména" choice when debt exists.
- An anonymised card uses the read-only G-C13 state plus a badge "Anonymizováno" and the date.
- Note dialog: the caption (D4).

**`screen-admin-staff`:** a row with `accountErased` shows "Smazaný účet"; only the deactivated state applies.

**i18n:** `account.data.*`, `customers.export.*`, `customers.retention.*`, `customers.anonymise.*`, `errors.<CODE>` in cs and en. **Copy (gender-neutral, only what is true):**
- "Účet v tomto centru smažeme. Vaše jméno a kontakty zmizí, historie rezervací a účetní záznamy u centra zůstanou bez vašeho jména. Nelze to vrátit."
- "Přihlášení zůstane, protože máte profil i v jiném centru." / "Tím zmizí i vaše přihlášení."
- "Máte nadcházející rezervace (2). Nejdřív je zrušte." / "Máte nezaplacený poplatek 150 Kč. Domluvte se prosím s recepcí." Nothing mentions paying online or credit.
- No deletion receipt and no e-mail are promised.

**Checklist (strict):** tokens only; `--mui-*` asserted on the danger actions and the dialog's amounts; ≥ 44 px on every action; states per the gap drawings.

### 10.2 Gap drawings (the orchestrator draws them with `/generate-mockups` in gap mode before T8 and T9)
- **G-D1** Delete dialog, phone and desktop, both scopes: no blockers; several centres listed; upcoming bookings; a debt; a blocker at another centre under "everywhere"; login kept because of another profile and because of a staff role; re-sign-in step; `pending`; failure.
- **G-D2** "Moje data" section: the two delete actions, the caption, the download's loading and failed states; the signed-out toast.
- **G-D3** Card: anonymised read-only state with the badge; the ⋯ menu's two actions; the anonymise dialog with and without debt, with merged profiles counted, with a login that will go.
- **G-D4** Customers list: "Exportovat" loading, done toast and failure; the retention caption with its dropdown, saving, saved and failed; the shorten dialog with the count; the caption when text search is ignored.
- **G-D5** Staff row "Smazaný účet"; note dialog with the caption.

### 10.3 Deviations from the mockups (each gets its strict-mode line in the running notes)
- **D1** "Anonymizovaný zákazník" reads **"Anonymizovaný profil"**: gender-neutral (owner's rule).
- **D2** The caption "Účetní doklady uchováme po dobu, kterou vyžaduje zákon; ostatní údaje anonymizujeme." becomes the copy above: v1 issues no accounting documents, and copy promises only what the system does. Payments restores a sentence about documents.
- **D3** The anonymised row in the customer list is not drawn in the list: thousands of nameless rows would bury the list, and search cannot find them. They stay reachable from any booking.
- **D4** One caption added to the note dialog (not drawn), so staff know notes are part of a copy.
- **D5** `screen-admin-customers`' "Kredit" column stays hidden (credit).

## 11. Tasks

At most 3 in parallel. Phase A: T1. Phase B: T2 ∥ T3. Phase C: T4 ∥ T5. Phase D: T6 ∥ T7. **Gap drawings G-D1–G-D5 before phase E.** Phase E: T8 ∥ T9. Phase F: QE. Each task appends to the LOCKED plan's `## Implementation notes (running)` as it works and commits from a private index (`.wiki/dev-environment.md`, "Several agents at once"). **Per-task gate:** `npm run ts:check`, `npm run lint:check`, `npm run knip` in the touched workspace plus the touched test files; the full `node scripts/verify.mjs` (and `npm run test:e2e:pg` in `api/`) runs at each phase end.

**Tokens:** as the calendar design §12 (`tok`, `ctok`, `$ADMIN`, `$REC`, `$CUST`, `$SREC`, `J='-H "Host: jih.localhost"'`, `S='-H "Host: sever.localhost"'`), plus `$RREF=$(tok test-reception-refund)`, `$ERASE=$(ctok test-customer-erase)`.

**T1 (api-dev): schema, functions, guards.**
- Files: `api/prisma/schema.prisma` + `*_customer_data` (§3.2, §3.3); `docs/erd.md` (§3.4, Choices 81–85, `Last updated`); `docker/postgres/init/01-roles.sql`, `api/test/pglite-db.ts`, `api/test/config/pg-global-setup.ts`; `src/customer/{live-profile.ts, profile-lock.ts}`; `src/booking/bookings/eligibility.service.ts`; `src/booking/check-in/check-in.service.ts`; `src/identity/user-account.service.ts`; `src/common/dto/error.dto.ts` (4 codes); `src/customer-data/{config.ts, customer-data.module.ts, personal-data.port.ts, personal-data-map.ts, personal-data-steps.module.ts}`; `src/app.module.ts`; `api/.dependency-cruiser.cjs` (§8).
- Interfaces: §7.1; `LIVE_PROFILE`; `share(tx, id, { allowAnonymised? })`.
- Tests: `customer-constraints.e2e-spec.ts` (each CHECK); `test/identity/account-erasure-functions.e2e-spec.ts` (each step, `remove` refused before 24 h, FK keeps the anchor, sync refused and mapped on both adapters, `bts_app` has no UPDATE on `booking_event`, the detach function with no `app.centre_id` does nothing and never touches a staff row); `test/customer/anonymised-guard.e2e-spec.ts` (`LIVE_PROFILE`, 409 on each desk write, hold after anonymisation 404, check-in allowed).
- Evidence (psql, real stack): `\d+ customer_profile` shows the CHECK; `UPDATE customer_profile SET anonymised_at = now() WHERE id = <any>` as owner → violation; `\df+ app_account_erasure` shows the owner and `SECURITY DEFINER`; as `bts_app`, `UPDATE booking_event SET actor_account_id = NULL` → permission denied.

**T2 (api-dev; after T1): erasure core.**
- Files: `src/customer-data/erasure/{profile-erasure.service.ts, erasure-reapply.service.ts}`, `src/customer-data/steps/customer-personal-data.ts`, `src/booking/personal-data/booking-personal-data.ts`, `src/customer-data/erasure/{customer-erasure.controller.ts, erasure.dto.ts, erasure.enum.ts, erasure.mapper.ts}` (staff routes), `src/audit/audit.service.ts`; tests below.
- Interfaces: §5.1; `ErasureReapplyService.reapply(centreId)`.
- Tests:
  - `test/customer-data/personal-data-map.e2e-spec.ts` (catalog: every referencing table is mapped).
  - `test/customer-data/erasure-canary.e2e-spec.ts`: a rich profile with a merged duplicate, then **every tenant table scanned as `to_jsonb(row)::text`** for the name, e-mail, phone, phone as entered, note text, block reason, customer number and account id → none, in any table §2.1 does not name as holding it (a retained document); Sever's profile byte-identical.
  - `test/customer-data/erasure-figures.e2e-spec.ts`: `settled`, `settledByBooking`, `owedPastDue`, the calendar's outstanding, the booking history, the benefit report, the customer card's lines: **equal before and after**, on a profile with a fee, a benefit use and a multi-court order.
  - `test/customer-data/erasure-rules.e2e-spec.ts`: each mode against each blocker; `acceptDebt`; idempotent retry; imported history untouched and not failing the guard; pending outbox ends `no_address` through the worker; a `Document` with a future `retainUntil` stays, one without goes, with its bytes.
  - `api/test/pg/customer-erasure-concurrency.e2e-spec.ts` (§6).
- Evidence (`$J`, `$ADMIN`, after T7): `GET /customers/<karel>/erasure-preview` → no blockers; `POST /customers/<karel>/anonymise {"acceptDebt":false}` → 200; psql: the profile's contacts null, `customer_number` `anon-…`, person "Anonymizovaný profil", `CustomerErasure` entry with `trigger staff` and no name; `GET /calendar` on an old booking of Karel's shows the label; `POST /customers/<karel>/notes` → 409 `CUSTOMER_ANONYMISED`; `GET …/erasure-preview` as `$REC` → 403; rerun the seed.

**T3 (api-dev; after T1): export.**
- Files: `src/customer-data/export/{personal-data-export.service.ts, customer-list-export.service.ts, me-data.controller.ts, customer-export.controller.ts, export.dto.ts, customer-csv.mapper.ts}`, `src/common/csv/csv-cell.ts`, `src/benefit-cards/report/visits-csv.ts`, `src/auth/authorization/staff-permissions.ts`, `src/audit/personal-data-access.service.ts`; both steps' `export`.
- Tests: `test/customer-data/export-canary.e2e-spec.ts` (every canary present; soft-deleted note present; **another centre's profile absent**, asserted by scanning the file for Sever's seeded strings; no staff name anywhere; `format` pinned); self-service writes `export` with a null actor; staff writes it with the actor; `test/customer-data/list-export.e2e-spec.ts` (`reception` without Export 403, with Export 200, group filter, one `CustomerExport` entry, one access row per profile, anonymised and merged absent, BOM, the `=SUM(A1)` name neutralised, performance note at 50 000 in the pg suite); `logging-pii`.
- Evidence (`$J`): `curl -i -X POST /me/data-export` as `$ERASE` → 200, attachment header, `jq '.bookings | length'` matches the seed, `grep -c <sever string>` → 0; `POST /customers/export` as `$REC` → 403 `FORBIDDEN`; as `$RREF` → 200 CSV; psql: `select kind, actor_account_id` shows `export` rows with the actor and one `CustomerExport` audit entry with `rowCount`.

**T4 (api-dev; after T2): deleting, and the login.**
- Files: `src/apis/keycloak-admin/{keycloak-user.eraser.ts, keycloak-admin.module.ts}`; `src/customer-data/erasure/{account-erasure.service.ts, me-erasure.controller.ts}`; `src/platform/cron/{account-erasure-finish.task.ts, platform-cron.module.ts, staff-role-reconcile.task.ts}`; `src/cron/account-erasure-finish.ts`; `src/customer-data/erasure/customer-erasure.controller.ts` (the staff route gains the login rule); `src/staff/{staff.mapper.ts, staff.dto.ts}`; `test/mocks/keycloak*`.
- Tests: `test/customer-data/account-erasure.e2e-spec.ts`: one centre with another left (login stays); the last centre (login goes); everywhere, with a blocker at the other centre (nothing changes anywhere); active staff; a platform admin; a deactivated membership (anchor, the staff list shows `accountErased`); Keycloak failing at each step and the task resuming; stale token after each state → 409, no ghost mirror, no profile; 24 h `remove` and the e-mail free for a new subject; recent-auth 403 with no and with an old `authTime`; XC-3 between centres.
- Evidence: a fresh user created through the admin API and onboarded at jih only; `TOKEN` from an agent-browser sign-in (session storage), since a password grant has no `auth_time`. `curl -X DELETE $J /me/profile` with a password-grant token → 403 `REAUTH_REQUIRED`; with `TOKEN` → 200 `loginRemoved true`; `GET` Keycloak admin `/users/<id>` → 404; psql: mirror has the tombstone e-mail and `erased_at`; repeat `GET /me` with `TOKEN` → 409 `ACCOUNT_ERASURE_PENDING`, no new row. With `$ERASE`'s browser token after T7 and the blockers handled: `DELETE /me/profile` at jih → `kept_other_profiles`; `GET /me` at sever still shows the profile; `api`'s `node dist/cron/account-erasure-finish.js` log line shows counts only.

**T5 (api-dev; after T2): retention and the job.**
- Files: `src/customer-data/retention/{inactivity.ts, retention.controller.ts, retention.service.ts, retention.dto.ts, retention.mapper.ts}`; `src/customer-data/cron/{customer-anonymise.task.ts, customer-data-cron.module.ts}`; `src/cron/customer-anonymise.ts`; `src/customer/me.service.ts`; `src/audit/audit.service.ts`.
- Tests: `test/customer-data/inactivity.e2e-spec.ts`: 37 and 35 months around the boundary, at month ends and across DST; a future booking; an expired hold does not count, a cancelled booking does; attendance; a sign-in; `lastActivityAt` from import; a merged duplicate never selected alone; job idempotent; a suspended centre skipped; the last profile's login follows; batches; a failing centre logged and the run exits non-zero; the document sweep. Retention: range 400, unchanged no audit, impact equals what the job then does; reception 403.
- Evidence (`$J`, `$ADMIN`): `GET /customer-data/retention` → `36`, `nextRunCount 1`; `GET …/impact?months=12` → the larger count; `npm run build && node dist/cron/customer-anonymise.js`; psql: Karel anonymised, Marie and the signed-in customer not; `GET …/retention` → `nextRunCount 0`; rerun the seed. `curl -X PUT … {"anonymiseAfterMonths":6}` → 400.

**T6 (api-dev; after T2, T4): restore.**
- Files: `src/platform/snapshots/{restore.service.ts, snapshots.module.ts}`.
- Tests: `test/platform/restore-erasure.e2e-spec.ts`: snapshot, erase, restore → still anonymised, with no second entry, bytes gone; an account erased after the snapshot is not resurrected as a holder; a failing re-apply → restore failed, `ERASURE_REAPPLY_FAILED`, centre still suspended; an absent centre restores with the archive's state and the limit noted.
- Evidence (real stack, platform console token): export jih, anonymise Karel, suspend, restore → `completed`; psql: Karel still anonymised; reactivate; the rows are as expected; rerun the seed.

**T7 (api-dev; after T4, T5): seed.** Files: `api/prisma/seed/{customer-data.seed.ts, index.ts, people.ids.ts, identities.seed.ts}`, `keycloak/realm-export.json`, `api/test/tenancy/tenancy-invariants.e2e-spec.ts` (`IDENTITY_PROFILES`); the `.wiki` lines go to the report. Accept: seed twice → identical counts; a seeded person erased in a run is restored by a rerun. Evidence: psql per §9.

**T8 (web-dev; after T3, T4, G-D1, G-D2): customer screens.** Files: §10.1 `features/account/*`, `utils/downloadFile.ts`, i18n, `docs/testing-guide.md` ("Your data"), tests (dialog states; blockers from the MSW answer, no client arithmetic; re-sign-in path; signed-out toast; failure; a download). Evidence (agent-browser, test-customer-erase, `http://jih.localhost:5173/profile`): "Stáhnout moje data" saves a JSON; "Smazat účet v tomto centru" shows the upcoming booking and the fee; cancel the booking, have the admin waive the fee; delete → signed out, toast; sign in again at sever → the profile is there; a fresh user with only jih, "Smazat všude" → sign-in refused afterwards; `--mui-*` on the danger actions; 375 px bottom sheet; no text offers online payment or credit.

**T9 (web-dev; after T2, T3, T5, G-D3–G-D5): staff screens.** Files: §10.1 `features/customers/list/*`, `features/customers/card/*`, `features/staff/*`, i18n, tests. Evidence (agent-browser): test-reception sees no "Exportovat"; test-reception-refund exports a group, the file opens, a name with `=` is neutralised; test-centre-admin sets the period, the check shows, reload keeps it; a shorter value opens the dialog with the count; anonymises Karel from his card with the dialog; his card is read-only with the badge; a past booking on the calendar shows "Anonymizovaný profil"; rerun the seed.

**QE (phase end, quality-engineer):** runs `npm run test:e2e`, `npm run test:e2e:pg` and `node scripts/verify.mjs`, then the real stack per the doctrine. Authors and commits `e2e/web/specs/customer-data.spec.ts`; creates its own Keycloak users for "everywhere"; reruns the seed in `afterAll`. Flows:
- GDPR-1: the copy, opened and asserted against the seed; delete at jih; the figures on the calendar and the benefit report unchanged.
- GDPR-4: a profile at jih and sever; per centre, then everywhere with a blocker elsewhere, then everywhere; a stale browser tab.
- GDPR-2: the job through its entry script; 37 and 35 months; the period's dropdown.
- XC-16: export by reception refused, by reception-refund logged; the rows on the audit log screen once centre-administration has landed.
- XC-3: another centre's ids → 404; the file holds no Sever string.
- Restore: as T6.
- The 8-item checklist on `screen-account-profile`, the delete dialog, the list and the card at 375, 768, 1024 and 1440 px.
- Device handoff: none; mobile regenerates only.

### 11.1 Security test plan
- **Self-service** (`DELETE /me/*`, export, preview): no token 401; expired 401; a staff token with no profile → 404; no id in any path; recent-auth 403.
- **Staff routes** (`expectStaffProtected`): no token 401; a customer token → the unknown-route 404; foreign-centre staff → 404; no `otp` → 403 `TWO_FACTOR_REQUIRED`; reception → 403 on anonymise, previews and retention; reception without Export → 403 on both exports.
- **Support** (`expectSupportProtected`): an active grant → 404 on all; `SUPPORT_ROUTES` pinned; no new route.
- **XC-3** (`expectForeignCentre404`): `customerId` and `groupId` of another centre.
- **Whitelist 400s:** `centreId`, `profileId`, `accountId` on `AnonymiseCustomerDto`; `updatedBy` on `SaveRetentionDto`; a body on `DELETE`; `months` of 0, 11, 121, 1.5.
- **Privilege:** `bts_app` cannot update `booking_event`, `customer_consent`, `audit_*`; cannot `DELETE` from the mirror; the functions refuse a wrong step; `app_detach_customer_booking_events` with another centre's ids changes nothing.
- **Eraser:** a platform admin's Keycloak user is never deleted, by any path.
- **CSV:** formula injection; `no-store`.
- **Logs:** the export's body, names, e-mails and the list export never logged, `LOG_BODY_ENABLED` on or off.

## 12. Review focus
- The steps, not ad-hoc code, touch a person's rows; the map lists every table; the canary is generic over the catalog.
- No money row, booking status or `version` changes in an erasure. Only `updated_by`.
- `deletedAt` and `anonymisedAt` always together; the CHECK is the guard.
- Keycloak: only the eraser, only after the protected-role check, never in a transaction.
- The login machine resumes from every state; `remove` waits 24 h; nothing else writes the mirror.
- No personal value in an audit entry, access row, log line or error detail, a staff name in the copy, or a second centre's data.
- Copy: no online payment, no credit, no promised e-mail, no gendered forms.

## 13. The cases most likely to bite
1. **The customer's own account id on append-only rows.** `booking_event.actor_account_id` ties anonymised history at Jih to the live login kept for Sever. The FK's SetNull only fires when the account is deleted, so a per-centre deletion needs the definer function. A self-export row must not carry the account id for the same reason.
2. **A stale token re-creating the person.** A 30-minute access token still calls `GET /me`, whose sync would insert a fresh mirror with the old e-mail. Hence the refusal and the 24-hour wait before `DELETE`.
3. **A restore resurrecting people.** Both the profile and, via `remapAccounts`, the account mirror. §2.8 covers both, and the centre stays suspended on failure.
4. **Soft-deleted rows are still data.** A deleted note's text remains. `deleteMany` is not filtered by the extension, reads are: T2's canary finds a missed one; T3 proves the copy includes them.
5. **The merged duplicate.** It has its own e-mail, phone, person and consents. Anonymising only the survivor leaves a real person on a row no screen shows.
6. **A blocked customer deleting to come back clean.** Erasure wins: no hash or tombstone of the e-mail is kept, because that would itself be retained personal data, and a new e-mail defeats a block anyway. A debt does stop self-service. Recorded as a known limit of CUS-7, not a bug.
7. **An unresolved benefit booking at erasure.** Without `allowAnonymised` it stays in the desk's list forever. With it, the desk can still confirm the visit for the provider's statement, and the attendance row points at the anonymised person.
8. **Imported history.** `booking_imported_history_guard` refuses any update to those rows except a merge's. The `updated_by` sweep must exclude them; a test proves erasure does not fail on them.
9. **Debt in a report.** An anonymised profile's fee must stay in "unpaid" figures under the label. It is correct, and looks odd.
10. **"Delete everywhere" half done.** Preflight every centre before the first write; afterwards, resume ignores blockers because the request was accepted.
11. **A centre shortening the period.** One dropdown change can erase thousands at night. The dialog and the shared fragment are the protection; the import's dry-run report covers the same surprise after a migration.
12. **`Person` fields in the search trigger.** Writing the label refolds the keys; the search skips the profile only because `deleted_at` is set. Forgetting it makes every anonymised person match "anonym".
13. **Month arithmetic.** 36 months back from 31 May is a clamped date, in centre-local days. One helper, tested at month ends and across DST.
14. **The list export inside one transaction.** At 50 000 rows the access rows are batched; a failure rolls the whole log back, and nothing is answered: no export without its log.
15. **Reading `updated_by` as a staff action.** A person who is also staff at the same centre: only rows owned by the erased profile are cleared, never their staff work on price lists or other customers.

## 14. Questions for the owner
None changes what gets built. The legal checks in §2.7 (rows 2, 3, 5, 6, 7, 8, 9) are for a lawyer and an accountant before the first live centre, alongside the processing contract already open (XC-17); the recommendations stand until then.

### 14.1 Architect's calls (recorded, overrulable)
1. Anonymise in place with a fixed label; `deletedAt` set with `anonymisedAt` so the search function stays untouched.
2. The copy is a direct JSON download, per centre. *Why:* no stored second copy, no dependence on e-mail. JSON satisfies "structured, commonly used, machine-readable"; a friendlier format can come when a centre asks.
3. Staff notes and the block reason are in the copy. *Why:* they are data about the person; exempting them would need a legal basis nobody has named. Staff are told in the note dialog. **This is the call the owner may most want to know about.**
4. Activity = bookings, attendance, sign-ins here, the source's last visit. Period 12–120 months. A shortening that affects people asks first.
5. Restore re-applies erasures from the audit log; a failure keeps the centre suspended.
6. A new module `src/customer-data/`, with a step per owner of rows.
7. Deleting needs a sign-in within 15 minutes.
8. Upcoming bookings block every path except the job's and a resume: erasure never cancels or moves money. Debt blocks self-service; the admin may accept it; the job ignores it (§2.7 row 5).
9. Staff may export for and anonymise a customer, because a walk-in has no login. Export permission and centre admin respectively, matching §2.2.
10. Columns of the list export: no last visit, no notes, no block reason (XC-14).
11. The anonymised row is not listed (D3).
12. Accounts of former staff stay as nameless anchors (Choice 83).
13. A new database role for the two tenant-crossing functions rather than widening the search role.

## 15. ADR drafts (draft, number at wiki-sync; after the benefit-cards drafts)
- **ADR-A — Anonymisation in place.** Survivor and merged duplicates in one transaction: contacts, links and preferences null; `customerNumber` replaced; the person's name set to a fixed label in the centre's language; `anonymisedAt` and `deletedAt` set together under a CHECK. Bookings, orders, attendance, benefit uses, consents, access rows and audit entries stay. Live = not merged and not anonymised; desk writes answer `CUSTOMER_ANONYMISED`; check-in may still resolve a past booking. Supersedes customers §7.4's plan for the search function and the e-mail unique. *Why:* every reader keeps working, and figures stay exact because no money row changes.
- **ADR-B — One step per owner of personal data.** `PERSONAL_DATA_STEPS`, a fixed array like `PROFILE_MERGE_STEPS`, gives each owner blockers, export and erase. `PERSONAL_DATA_MAP` lists every table; a catalog spec fails on an unlisted one, and a canary spec scans every tenant table after an erasure. *Why:* new tables must not silently escape GDPR.
- **ADR-C — The login's removal is a resumable state machine.** Requested → profiles erased → mirror stripped → Keycloak user deleted → erased → removed after 24 h, or kept as a nameless anchor when a deactivated membership holds it. `app_sync_user_account` refuses a subject in erasure. Only `KeycloakUserEraser` deletes users, after refusing a platform admin. An active staff membership or platform role keeps the login. `src/customer-data/` joins `src/staff/` and `src/identity/` as a reader of the Keycloak module under its own rule. Clarifies ADR-0017, ADR-0018, ADR-0049; closes "GDPR delete vs staff memberships".
- **ADR-D — `bts_customer_erasure`.** A NOLOGIN BYPASSRLS role owning `app_account_erasure_state` and `app_detach_customer_booking_events`, with column-level grants, provisioned before the migration. `booking_event` stays append-only for `bts_app`. Extends ADR-0010, ADR-0018, ADR-0059.
- **ADR-E — Retention.** Money and history rows stay forever without personal data; documents printing a name stay until `Document.retainUntil`, then a sweep removes them. Legal periods are per country and confirmed by an accountant (design §2.7). Implements XC-17, GDPR-1.
- **ADR-F — Erasures survive a restore.** `CustomerErasure` audit entries are re-applied after pass 2 while the centre is suspended; mirrors of deleted Keycloak users are removed; a failure fails the restore. A restore into an absent centre cannot re-apply later erasures. Extends ADR-0034.
- **ADR-G — Dev realm: `test-customer-erase`** (Erika Mazalová, subject …109, profiles at jih and sever), password = username; `.wiki/dev-environment.md` lists it and `bts_customer_erasure`. Extends ADR-0020.

## 16. Open questions

**This card closes:**
- GDPR delete vs staff memberships (§2.4).
- Restore and GDPR; "GDPR erasures done after a snapshot" (§2.8).
- GDPR over merges; `anonymisedAt` in the live predicate, search and the e-mail unique (§2.2).
- A deleted user's old customer profile keeping `email_normalized`, for erasures (a null address). An out-of-band Keycloak deletion stays owned by accounts-sign-in.
- Audit values and personal data, for this card's entities.

**New:**
- The legal checks of §2.7. Owner: owner, with a lawyer and an accountant, before the first live centre.
- `Document.retainUntil` values and the `BillingDocument` row of the ERD. Owner: payments.
- Credit, passes and memberships as blockers and steps. Owner: each card.
- `ExternalRef` erasure and re-run skip; the import's dry-run count. Owner: the import card.
- Cron schedules for `customer-anonymise` (daily) and `account-erasure-finish` (hourly); provisioning `bts_customer_erasure` before the migration; database backup retention. Owner: hosting.
- `SupportGrant.reason` may name a person and is not reachable by an erasure. Owner: design, if support ever pastes one.
- A blocked customer can delete and return clean (§13.6). Owner: owner, if a centre complains.
- A friendlier format for the copy. Owner: design, when asked.

**Unchanged:** GDPR processing contract template (XC-17).

## Card update for `/wiki-sync`

- **Status:** Discovery → In progress when `/team-lead` locks the plan; link the LOCKED plan doc.
- **Mockup anchors:** unchanged; add G-D1–G-D5 once drawn.
- **API surface:** replace the indicative list with §4.1; the drawn `PUT /admin/settings/retention` is `PUT /customer-data/retention`.
- **ADRs affecting this feature:** the drafts A–G once landed, plus ADR-0010, ADR-0018, ADR-0034, ADR-0049, ADR-0059, ADR-0060, ADR-0061, ADR-0063.
- **Binding invariants:**
  - An erasure changes no money row, booking status or `version`.
  - `anonymisedAt` and `deletedAt` move together, and contacts are null under a CHECK.
  - Every table holding or naming personal data is in `PERSONAL_DATA_MAP`.
  - Keycloak users are deleted only by `KeycloakUserEraser`; a platform admin never.
  - A subject in erasure cannot sync.
  - No customer's account id remains on a row of an anonymised profile.
  - Copy: no online payment, no credit, no promised e-mail, gender-neutral.
- **Seed lines:** as §9; the indicative lines on `test-customer` move to `test-customer-erase`.
- **Deviations D1–D5 and gap drawings G-D1–G-D5:** as §10.
