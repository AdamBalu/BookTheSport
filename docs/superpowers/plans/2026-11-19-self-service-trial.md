# Self-service trial — LOCKED plan

Owner, 2026-11-19: "i want a demo that I can send to anyone (everyone)"; "as little info needed as possible - just the centre's name"; "when multiple people try to log in at the same time, it will work for them and show them their own data". Owner chose the built-in test payment page (design §12 q1) and supplied the Turnstile site key `0x4AAAAAAGIwGkq00oywKE4k`.

**Binding design:** `docs/superpowers/specs/2026-11-19-self-service-trial-design.md`. Every task below implements the design section it names; the design's contract (§2), schema (§5), security table (§6), dependency rules (§7) and tests (§8) bind. Proposed spec ID PLT-5 (design §11). Fidelity: strict; the trial banner and ribbon are inline lines with existing components (no new cards), the site section follows the site's existing hero styles.

**Hosting for now:** the owner's PC through the Cloudflare tunnel (`*.bookthesport.com` → the public proxy), until the Hetzner server exists. Nothing in the code may assume the PC; hosts come from config as designed.

## Batches and owners

| Batch | Task (design §9) | Owner | Risk |
|---|---|---|---|
| 1 | A1 schema + migrations + ERD; A2 `CentreFactory` | api-dev | high |
| 1 ∥ | A3 shared sample writer (seed helpers moved to `src/platform/trials/sample/`, id factory, `trial-sample.ts`, `TrialSampleWriter`) | api-dev | high |
| 2 | A4 trial access; A5 public endpoints, Turnstile, caps, CORS, runner | api-dev | high |
| 3 | A7 mail suppression, `centre-context.trial`, noindex; A6 expiry + purge | api-dev | high |
| 3 ∥ | W1 `#trial-login`, banner, ribbon, hidden restricted actions | web-dev | low |
| 3 ∥ | S1 site button + trial section | main thread / web-dev | medium |
| 4 | A8 + W2 test payment page; W3 console filter | api-dev, web-dev | high |
| 5 | O1 (PC tunnel now, server later); Q1 Playwright | main thread, quality-engineer | medium |

Online payments on the PC already go through the local fake gateway, so the trial is usable before batch 4.

## Implementation notes (running)

### A1 — schema, migrations, ERD (api-dev, 2026-11-19)

- **Four migrations, not three.** `20261119181716_trial_centres`, `20261119182053_trial_purge_functions`, `20261119182117_trial_simulator_provider`, `20261119182134_trial_simulator_guard`. The gateway-account trigger compares against `'trial_simulator'`, so it sits in its own migration after the `ALTER TYPE … ADD VALUE` (design §5.2 had it in migration 2).
- **`app_trial_purge_append_only(p_centre uuid, p_grace_days int)`.** The grace is an argument (the caller passes `TRIAL_PURGE_GRACE_DAYS`); a negative or null grace raises. It passes for `kind = trial` and either (`status = suspended` and `trial_expires_at + grace < now()`) or a `platform_trial_signup` row with `status = failed`, re-checked under `FOR UPDATE` of the centre row. It sets `app.centre_id` for its two deletes and puts the caller's value back, so it works under FORCE RLS whether or not the function owner is a superuser (the pattern of `20261030091251_pricing_validity_fix`). EXECUTE: `bts_platform` only. No `app_trial_purge_accounts` function: `bts_platform` already holds DELETE on `identity_user_account` (A6 deletes trial accounts directly).
- **Guard branch.** The five guard functions that honour `app.platform_restore` (`billing_document_immutable_guard`, `booking_imported_history_guard`, `number_series_only_up_guard`, `product_gift_voucher_code_once_guard`, `product_pass_allowance_not_overdrawn_guard`) also pass for `bts_platform` with `app.trial_purge = on`, only when the row's centre (`OLD.centre_id`; `NEW.centre_id` for the AFTER INSERT pass-use trigger) is `kind = trial`. A6 sets `app.trial_purge` exactly as restore sets `app.platform_restore`.
- **Gateway trigger** `payment_gateway_account_trial_simulator` fires on INSERT and on UPDATE OF `provider, centre_id` only, so archiving a converted trial's simulator account (design §4.4) stays possible.
- **ERD:** the trial-account relation is drawn `Centre |o--o{ UserAccount` (the FK is nullable), not `||--o{` as the design's sketch reads. Design choice 133 added.
- **Tests:** `test/platform/trial-schema.e2e-spec.ts` (CHECK, definer function, guard branch, gateway trigger), also in the real-PostgreSQL list (`jest-e2e-pg.json`); the tenancy invariants list `platform_trial_signup` among the tables bts_app may not read.
- **FE contract:** `PaymentProvider` in `openapi.json` gains `trial_simulator` (web regenerates; no web code switches on it).

### A2 — CentreFactory (api-dev, 2026-11-19)

- `CentreFactory.create(tx, data, actorId, trial?)` runs inside the caller's `PlatformDb.run`, so the console's create keeps its one transaction and its slug/domain conflict mapping. `trial` is `{ kind: 'trial', trialExpiresAt }`; for a trial the audit entry's new values also carry `kind` and `trialExpiresAt`. Standard centres audit exactly as before.
- `CENTRE_SELECT` moved next to the `PlatformCentre` type in `platform-centre.mapper.ts` (the select that reads it); the dependency-cruiser rule `module-live-sources-only` now lets `centre-factory.ts`, instead of `platform-centres.service.ts`, import the domains' defaults (same exception, moved with the code).
- **Open for A5:** the audit entry goes through `AuditService.recordPlatform`, which requires a platform-admin actor. The trial job has none, so A5 must give the factory a system-actor audit path (for example an `actorKind` argument through `recordAs`-like writing with `centreId: null`), not fake a platform admin.

### A3 shared sample writer (api-dev, 2026-11-19)

- **Design decision — where the seed composition went.** Moved (git history shows `demo-bookings.ts` → `sample-demand.ts`, `demo-values.ts` → `sample-values.ts`) into `api/src/platform/trials/sample/`, one file per concern: `sample-catalogue`, `sample-pricing`, `sample-customers`, `sample-products`, `sample-sales` (sale context, desk sale, receipts, credit top-ups), `sample-billing` (series plan, seeded numbers, company and series, test gateway, silent mails), `sample-ledger` (`postSeededLedger`), `sample-bookings` (stories, `openRange`, pricing, `sampleBookingRows`, `insertBookings`), `sample-demand` (the week plan), `sample-centre` (`SampleCentre` + `writeSampleCentre`, the composition `seedDemoCentre` ran). `prisma/seed/**` imports them back; what only a rerun needs (clearing, `writeBookings`' deletes, `clearSeededLedger`, `resetDeskProfiles`, test identities) stays in the seed.
- **Design decision — id factory.** `IdFactory = (kind, n) => string` (`sample-ids.ts`); trials use `centreIds(centreId)` = RFC 9562 v5 uuid of `(centreId, "<kind>:<n>")` built with `node:crypto` (no uuid dependency). Price rows take a `PriceRowIds` function: the seed keeps `pricing.seed`'s `rowId`, a trial uses `uuidV5(priceListId, "row:<i>")`. The jih-specific defaults that lived inside the moved code became parameters: `StoryRules` (policy, hold, tiers) for `sampleBookingRows`, `unlistedHourlyMinor` for unpriced seeds (the dev seed's Badminton fallback is a wrapper in `booking.seed.ts`), `grantsGroupId` is now required on `membershipValues`, the gateway seal is a `SealSecret` function.
- **Deviation — dependency-cruiser exceptions.** The moved code reaches what the seed reached and the public surfaces do not export: `sales/ledger/posting`, `sales/orders/order-lines`, `pricing/engine/pricing.engine`, `products/passes/pass-uses.service`. `src/platform/trials/sample/` is added to the `from` exemptions of `sales-public-surface`, `ledger-private`, `pricing-public-surface` and `products-public-surface`, and `trial-sample-writer.ts` alone to `gateway-cipher-private` (it seals the test merchant until A8). Each rule's comment says why. Widening a boundary is an ADR under the static-analysis doctrine: ADR draft for `/wiki-sync` — "The trial sample writer composes rows through the same internals as the demo seed it was moved from (design §1.2 pt 3); its folder is exempt from the four surface rules, and is itself reachable only from `src/platform/trials/` and `prisma/seed/` (`trial-sample-writer-only-from-provisioning-and-seed`)."
- **Deviation — module flags.** `bts_app` cannot update `centre` (REVOKE), so the writer cannot set the eight flags. `SampleCentre.modules` carries them (all on in `trialSample`); they are the schema defaults, so a centre `CentreFactory` creates already has them. A2/A5: if `CentreFactory` ever takes module flags, pass `trialSample(...).modules`.
- **Deviation — "inserts only".** The shared writers are the seed's upserts; on a fresh trial centre every upsert inserts and every `deleteMany` matches nothing (bts_app holds DELETE on those tables; the append-only ledger, booking events and consents are only inserted). The seed-only clears stayed in `prisma/seed/`.
- **Tradeoff — peak/off-peak.** "Two price lists (peak and off-peak)" is one list per sport with an off-peak band (weekdays 7–16) and a peak band (weekdays 16–22, weekend all day), each with default, student and member prices: two lists for one sport with the same filter and dates would overlap (`pricing_price_list_no_overlap`).
- **Tradeoff — the owner's profile.** Written as `MeService` creates one (account e-mail, centre language, self person from the account's name, else "Správce centra" / "Centre admin"), with no sign-up consent rows: the visitor has not accepted the terms, so the app's own consent step stays in charge.
- **Measured.** One trial on the stack's PostgreSQL: 340 bookings, 593 ledger transactions, 248 payments in 7.3 s (budget p95 < 10 s, timeout 60 s). The test sees the two concurrent writes succeed on PGlite too.
- **Open question for A5/A8.** The trial's gateway account is the demo seed's: Comgate provider, simulator merchant `fake-merchant-2`, test mode, sealed with the api's own key (`// A8: trial_simulator` in `trial-sample-writer.ts`). On stage/production it points at real Comgate with fake credentials until A8 lands.
