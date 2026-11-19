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

### A4 — trial access (api-dev, 2026-11-19)

- **`TrialAccessPort`** (`src/platform/trials/trial-access.port.ts`) injects nothing: every read runs in the caller's transaction (tenant, platform or import). It is provided by `AuthModule` (and exported from it, since `AccessGuard` lives there), and also listed in `SnapshotCoreModule` and `ImportCliModule`, which do not import `AuthModule`. No `trials.module.ts` was needed for A4.
- **No extra round trip for real centres.** `ResolvedCentre` gains `kind` and `trialExpiresAt` (read and cached by the resolver), so the exemption answers false for a standard centre without a query. Only staff without OTP at a live trial cost one indexed `userAccount.count` inside the guard's existing `TenantDb.run`.
- **Expired trial = suspended at once.** `CentreGuard` treats a `kind = trial` centre past `trialExpiresAt` as `suspended` (503 `CENTRE_SUSPENDED`, `@AvailableWhenSuspended` routes still answer), so the hourly A6 task is not the gate.
- **`ActorContext.trial?: true`**, set only when true, so existing `toEqual` assertions on the actor stay exact. Nothing writes it to the audit log yet (no column); it is there for A7/A6 or a later audit change.
- **Confinement** (`TRIAL_ACCOUNT_ELSEWHERE`, 403) on `GET /me` (the first `me` at a centre) and on `POST /me/profile` (create and desk-profile claim), before anything is written.
- **Invitations**: refused on a trial centre in `invite`'s first step (before any Keycloak call) and, for a trial account, by subject after the find-or-create and before `grantStaffRole`. Also refused in `sendInSlot`, i.e. a resend (it would grant `staff`) and a 2FA reset at a trial.
- **Going live**: `PATCH payment-gateway/mode` to live and its `GET …/mode/preview` answer 409 before the `PAYMENTS_LIVE_ALLOWED` check; the import tool's `golive` and `stage` refuse with `ImportRefusal('TRIAL_RESTRICTED')` (CLI, no HTTP). No route sets a custom domain on an existing centre, so the custom-domain refusal sits in `CentreFactory.create` for a trial with a domain. Snapshots: `SnapshotService.insertRunning` refuses, covering manual, `pre_import` and `pre_restore`.
- **Dependency rules**: `trials-public-surface` added; `core-not-to-domain`, `platform-module-leaf` and `import-platform-surface` gain the port as a named exception (design §7 says `AccessGuard`, `StaffService` and the import ask it).
- **For A5 (`createTrialUser`)**: the realm's user profile requires `firstName` and `lastName`. A user created without them is refused at sign-in with "Account is not fully set up" (seen on stack 23), so the trial user needs both names set (for example "Zkušební" / "správce").
- **Open**: an activated trial membership shows `twoFactorActive: true` in the staff list (the field means `activatedAt !== null`). The trial's own staff screen is hidden by W1 anyway; a rename would be a contract change.

### A7 — mail suppression, centre-context.trial, noindex, document quota (api-dev, 2026-11-19)

- **`NotificationOutcome.suppressed`** (migration `20261119190949_notification_suppressed`, `ALTER TYPE … ADD VALUE` alone). A trial centre's turn in `notifications-send` claims its due rows and settles each `skipped` / `suppressed` in the same `TenantDb.run`: no source load, no address read, nothing reaches SMTP. Rows count as `skipped` in the run's tally and log no failure line. A suspended (expired) trial is not visited at all, like any suspended centre; its rows go with the purge.
- **`centre-context.trial`**: `{ expiresAt } | null` (`CentreTrialDto`), read from the centre row the endpoint already reads. `status` / `suspended` stay the row's: an expired trial before the hourly task answers 503 `CENTRE_SUSPENDED` from `CentreGuard` everywhere else, which the web already treats as the suspended view.
- **`X-Robots-Tag: noindex`** is set by `CentreGuard` on every api response of a resolved trial centre (including the 503s). **The web's static HTML on a trial host is not served by the api: the header there belongs to the public proxy (ops), as agreed with team-lead.**
- **Document quota**: `TRIAL_DOCUMENT_QUOTA_MB` (default 20; Joi, `AppConfigService.trialLimits`, `.example.env`, `.env.test`). Checked in `DocumentService.storeImage` inside the row's step, so a refused upload removes its file again: 413 `TRIAL_STORAGE_FULL` when the centre's live documents plus the new one exceed it. Only request uploads are refused (`storePdf`, i.e. receipts, never: a refused receipt would retry forever). No lock: two simultaneous uploads can overshoot by one upload's size, which is all a disk cap needs. `TRIAL_STORAGE_FULL` is a new `ErrorCode` value (web regenerates).
- **Merge note for `trial-api` (A5)**: A5 adds its own `TRIAL_*` config; this branch's getter is `trialLimits` (and A6 adds `purgeGraceDays` to it), named apart so the two merge without a clash.
- Fixed on the way: `test/centre/centre-modules.e2e-spec.ts` expected the resolved centre without A4's `kind` / `trialExpiresAt`.

### A6 — trial lifecycle: expire and purge (api-dev, 2026-11-19)

- **One hourly task**, `TrialLifecycleTask` (`src/platform/cron/trial-lifecycle.task.ts`, run by `src/cron/trial-lifecycle.ts`, in `PlatformCronModule`, which now also imports `AuditModule` and `DocumentsModule`). Both lists are read once at the start, so a trial the run suspends is purged by a later run, never the same one. Each centre runs on its own; any failure → the run throws at the end (non-zero exit), the next run retries. Log codes `TRIAL_EXPIRED`, `TRIAL_PURGED` (also for a failed signup without a centre, with `signupId`), `TRIAL_PURGE_FAILED` (Sentry capture), plus `TRIAL_EXPIRE_FAILED` and `TRIAL_LIFECYCLE_DONE`; ids only.
- **Expire** is the PLT-2 status change by the system: `FOR UPDATE` on the centre, `status = suspended` + `suspendedAt`, a `recordSystem` audit entry, resolver invalidation after the commit, then `logoutUserIfPresent` for each trial account. The resolver call only reaches the cron process's own cache; the api's cache follows within its 60 s, and `CentreGuard` already answers an expired trial as suspended (A4), so nothing depends on it.
- **Purge** (`purge(centreId)`, public so S10 is testable): the guard (`kind = trial` and either suspended past `trial_expires_at + TRIAL_PURGE_GRACE_DAYS` or a `failed` signup — the same predicate as the definer function) is read under `FOR UPDATE`; a centre that fails it **raises** before anything is touched. Then Keycloak (logout + delete of every `trialCentreId` account and the signup's `keycloakSubject`; Keycloak's own 404 is done), `removeWebRedirectHosts`, the storage keys (raw SQL, so soft-deleted documents count), and one platform transaction (60 s timeout): `app.trial_purge = on`, the guard again under `FOR UPDATE`, `deleteCentreRows`, `app_trial_purge_append_only(centre, grace)`, the trial accounts, the signup, the centre, and a `recordSystem` entry `{ entityType: 'Centre', oldValues: { slug, kind: 'trial' }, newValues: null }` (a deletion entry; the design's `action: 'trial_purged'` has no column, the null new side says it). Files are deleted after the commit, best effort (`TRIAL_FILE_LEFT`).
- **Failed signups** purge with no grace: with a centre through the same purge; without one, only the Keycloak user (if any) and the row.
- **`deleteCentreRows(tx, catalog, centreId)`** moved out of restore pass 2 into `src/platform/snapshots/centre-rows.ts` with `PAIRED_WITH_SELF_REFERENCE`; restore calls it unchanged.
- **Keycloak**: `KeycloakAdminService.removeWebRedirectHosts(hosts)` shares one read-merge-write (`writeWebClient` / `changeWebClient`: mutex, session lock, confirming re-read, at most three writes) with `ensureWebRedirectHosts`; the mapper's `withoutWebClientRedirectUris` leaves a post-logout `+` alone. `logoutUserIfPresent` and `deleteUser` share `callForUser` (Keycloak's own "User not found" is done, any other 404 is 503). The platform reaches them through `StaffService.unregisterCentreWebHosts`, `signOutTrialAccount` and `deleteTrialAccount` (dependency-cruiser `keycloak-admin-only-from-staff`).
- **System audit**: `AuditService.recordSystem(tx, change)` (centre null, actor null, kind `system`). **Merge note for `trial-api` (A5)**: A5 adds its own system-actor path for `CentreFactory`; keep one of the two at merge.
- **Config**: `TRIAL_PURGE_GRACE_DAYS` (default 3, ≥ 0) in `AppConfigService.trialLimits.purgeGraceDays`.
- **Ops (O1)**: the hourly scheduled entry `node dist/cron/trial-lifecycle.js` is not in the repo (no deployment manifest); add it with the other cron entries.
- **Hosts removed twice**: before the transaction (retryable) and again after the commit (best effort, `TRIAL_HOSTS_LEFT`), because a `WebHostsEnsureTask` run that read the trial just before its purge could have put its hosts back; once the centre row is gone no later ensure adds them.
