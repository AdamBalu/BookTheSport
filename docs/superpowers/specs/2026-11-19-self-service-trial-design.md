# Self-service free trial — design

- **Date:** 2026-11-19
- **Status:** Draft design (software-architect), not yet a LOCKED plan
- **Owner request (2026-11-19):** a big "free trial" button on bookthesport.com; the visitor types only the centre's name and gets their own demo reservation system with everything on, isolated from every other visitor, ready at once.
- **Spec:** no requirement covers this yet. Proposed new ID **PLT-5** (text in §11). Touches PLT-1 (centre creation), PLT-2 (suspend), XC-15 (staff 2FA), XC-20 (platform sees no personal data), XC-6/ADR-0034 (snapshots), GDPR-3/4, PAY-1/ADR-0092 (gateway port), ADR-0126 (go-live is one-way).
- **Fidelity:** no mockup exists for the trial section on the marketing site or the trial banner in the app. The site is outside `VISUAL_FIDELITY` (`site/` is not a `web/` screen); the two small `web/` additions (banner, test payment page) need a `/generate-mockups` pass first under `strict`, or reuse existing components (see §9 W1, W2).

Decisions already taken by the owner, not reopened here: the name is the only input; no e-mail; credentials are shown on screen; the visitor is `centre_admin` of the trial and can book as a customer; no OTP for trial admins, real centres keep it; the trial runs 14 days and is then deleted unless converted; own subdomain per trial under a wildcard DNS route on the Hetzner server; redirect URIs through `KeycloakAdminService.ensureWebRedirectHosts`.

---

## 1. How a trial centre gets its data

### 1.1 Options weighed

| Option | Verdict |
|---|---|
| **A. Restore a template snapshot into a new centre id (ADR-0034)** | **Rejected.** `RestoreService` restores into the *same* centre id only: the manifest's `centreId` is the target, and every uuid PK is global, so a second copy collides on every row. It needs a suspended or absent target, takes a `pre_restore` snapshot, holds the per-centre data-job advisory lock, runs as one long platform transaction with a post-check of counts, and carries consents, gateway accounts, access and erasures. None of that suits a clone. The archive also holds fixed instants, so bookings would be days or weeks stale ("around today" fails), and the archive maps accounts by Keycloak subject (the template's people would be linked into every trial). Making it re-key every uuid, rewrite uuids inside `jsonb`, and shift every timestamp in local time (DST), while keeping booking states right relative to *now*, would be a second, riskier engine. |
| **B. Clone a live "template centre" table by table (catalog-driven, uuid remap)** | **Rejected as the main path.** It is attractive because the owner could edit the template in the admin UI. But it still needs a uuid-remap engine (columns and `jsonb`), a table allowlist, byte copies of documents, and a separate generator for everything that depends on time (bookings, check-ins, sales, ledger), so two mechanisms instead of one. A template centre would also have to be built and kept in production by hand, since the image has no seed code. |
| **C. Platform centre creation plus the domain services as a system actor** (create activities, price lists and bookings through the real services) | **Rejected.** Every service is shaped for a request (CLS actor context, request tenant transaction). The slot grid refuses bookings in the past, so there would be no history, and creating several hundred priced bookings one call at a time is slow. |
| **D. Dedicated provisioning service: shared centre factory, then a runtime sample writer in `src/`** | **Recommended.** |

### 1.2 Recommended: `TrialProvisioningService` (option D)

1. **The centre with its invariants.** Extract step 1 of `PlatformCentresService.create` (centre row, default customer group, `defaultBookingRows`, default number series, platform audit entry) into an injectable **`CentreFactory`** (`src/platform/centres/centre-factory.ts`). Both `PlatformCentresService.create` and the trial use it, so a trial gets exactly what every new centre gets, and a future invariant reaches trials automatically. There is no behaviour change for PLT-1.
2. **The sample, written from code, relative to now.** A **`TrialSampleWriter`** (`src/platform/trials/sample/`) writes one sample-centre definition (`trial-sample.ts`, shaped like the demo seed's `DemoCentre`) in **one `TenantDb.run(centreId, …)` transaction as `bts_app`**, with RLS on and inserts only. A fresh centre has nothing to clear, so no owner privilege is needed: `bts_app` may INSERT into the append-only and ledger tables. The sample contains:
   - all eight module flags on;
   - 2–3 sports from the sport presets (for example tennis, padel, badminton), 5–6 courts, opening hours the same every weekday, and one closure;
   - the default group plus a student group and a "member" group, and two price lists (peak and off-peak);
   - products: a 10-entry pass, a monthly membership, a gift voucher and a discount code;
   - MultiSport coverage on one activity, and the student-status rule;
   - the company and number series, and the **trial test gateway account** (§1.4);
   - about 12 desk customers with Czech names, of which some hold a pass, some have credit and one is a student;
   - **the trial admin's own customer profile**, linked to their account, so "book as a customer" works at once;
   - **bookings from 3 days back to 4 days ahead of the centre-local today**, computed from `now` at provisioning time, with the demo seed's deterministic demand curve and stories: played-and-paid in the past, checked-in for what is running now, and paid ahead or pay-at-desk for the future;
   - a few pass and credit sales.
3. **Shared with the seed, not copied.** The seed's composition helpers are moved into `src/` and imported back by `prisma/seed/demo/*`, not duplicated (the jscpd ratchet would fail, and a copy would drift). The helpers are: the booking rows and stories (`bookingRows` / `writeBookings` / `priceLines` / `openRange` from `booking.seed.ts`), the demand plan (`demo-bookings.ts`), the ledger composition (`postSeededLedger`, which already wraps `src/sales/ledger/posting.ts` `postLedger` / `chargeEntries` / `paymentEntries`), the sale context (`saleContext`), and the catalogue and pricing writers. Their new home is `src/platform/trials/sample/` (or a neutral `src/sample-data/` if the demo seed also uses it). Only the id scheme changes: `demoId(centre)(kind, n)` gives fixed ids, and the shared writer takes an **id factory**. The trial factory is `uuidv5(centreId, "<kind>:<n>")`, so ids are deterministic per trial and never collide across trials. The seed keeps its fixed ids. A useful side effect: the sales demo centres (Victoria, Sprint, Hangar) can then be refreshed "around today" on the production server, where the image has no seed code and no ts-node (follow-up, not in this scope).
4. **Why this keeps bookings around today:** nothing is stored with a date. Every instant comes from `todayIn(timezone, now)` / `instantAt(...)` at the moment of provisioning, and each booking's state is chosen against the same `now`. A trial that has lived for 10 days naturally shows the history it built itself.
5. **Speed budget:** provisioning runs in the background (§2.4). The target is p95 under 10 s on the Hetzner box (roughly 300–400 bookings with orders and ledger lines, in one transaction with an explicit `timeout` of 60 s, like the seed's 180 s for 10 centres).

### 1.3 Steps (no distributed transaction; each step its own `PlatformDb.run` / `TenantDb.run`, never nested)

1. *(request)* Validate, verify Turnstile, check caps, insert `TrialSignup(status=provisioning)` (§2).
2. *(request)* Generate the username and password, then **create the Keycloak user** (§3). If Keycloak fails, the signup is marked `failed` and the answer is 503 `IDENTITY_UNAVAILABLE`.
3. *(job)* `CentreFactory.create` with `kind=trial`, `trialExpiresAt = now + 14 d`, a random slug and the typed name.
4. *(job)* Mirror the account (`app_sync_user_account`, plus `trialCentreId` set by the provisioning step), then write the `centre_admin` membership (`canRefund`, `canExport`).
5. *(job)* `TrialSampleWriter.write(centreId, ownerAccountId, now)`.
6. *(job)* `KeycloakAdminService.ensureWebRedirectHosts(centreWebHosts(centre, baseDomains))`.
7. *(job)* `TrialSignup.status = ready`.

A failure in steps 3–6 marks the signup `failed` with a `failureCode`. The purge task (§4) removes whatever exists (Keycloak user, centre rows, hosts) within its next run. A boot sweep (the pattern of `data-job-boot-sweep.ts`) marks `provisioning` rows older than 5 minutes as `failed`, so a restart mid-job never leaves a half-made trial counted against the caps.

### 1.4 Online payments in test mode

In stage and production `COMGATE_API_URL` is pinned to the official Comgate URL (`config/schema.ts`), and no BookTheSport merchant account exists yet (ADR-0092: "a fake gateway … stands in until a merchant account exists"). The fake Comgate lives in `test/mocks/` and is not in the image. **Recommendation: a trial-only provider `PaymentProvider.trial_simulator` behind the existing gateway port.** It runs in-process, with no HTTP call. Its hosted page is a `web/` route `/pay/test/:paymentRef` with "Pay", "Decline" and "Cancel" buttons. The page calls `POST /trial-gateway/payments/:ref/outcome`, which drives the same confirmation path a Comgate notification drives (`payment-confirmer.ts`), so refunds, credit top-ups, holds and receipts behave as they really do.

Guards:
- The provider is accepted only on a `kind=trial` centre: a service guard plus a BEFORE INSERT/UPDATE trigger on `payment_gateway_account` that checks `centre.kind`.
- A trial can never go live: `GATEWAY_WENT_LIVE` switch, `PAYMENTS_LIVE_ALLOWED` and `golive` all refuse with 409 `TRIAL_RESTRICTED`.

The alternative, a BookTheSport Comgate merchant account used in Comgate's test mode, needs a contract with a third party and is listed as an owner choice (§12).

---

## 2. The public endpoints

### 2.1 Where they live

The routes are served on **`PLATFORM_HOST`** only, and answer 404 elsewhere, like platform routes do (`AccessGuard.checkPlatformAdmin`'s host check). This avoids a new DNS name, certificate or Keycloak client. They are `@CentreScope('none')` and `Access.public()` with a justification comment: genuinely anonymous sign-up, the one other public surface beside health. Every step runs outside a request transaction (pattern "Long work outside the request transaction").

**CORS:** the static site (Cloudflare Pages) calls `https://<PLATFORM_HOST>/trials` with `fetch`. Add route-scoped CORS (not global) for exactly these two routes:
- `Access-Control-Allow-Origin` is echoed only for origins in a new `TRIAL_SIGNUP_ORIGINS` (Joi: list of `https://` origins; dev `http://localhost:8788` for `wrangler pages dev`);
- `Allow-Methods: POST, GET`;
- `Allow-Headers: content-type, x-trial-token`;
- no credentials (no cookies);
- `Vary: Origin`;
- preflight `OPTIONS` answered by the same middleware.

The api still has no CORS anywhere else.

### 2.2 `POST /trials` — start a trial

Request `CreateTrialDto` (whitelisted, `forbidNonWhitelisted`):

| field | type | rules |
|---|---|---|
| `centreName` | `string` | trimmed, 2–80 chars, no control characters, NFC-normalized; the centre's display name |
| `language` | `'cs' \| 'en'` | the site page's language; becomes `defaultLanguage` and the Keycloak `locale` |
| `turnstileToken` | `string` | ≤ 2048 chars |
| `website` | `string`, `@NotRequired()` | honeypot: a non-empty value answers a **fake 202** with no work done (bots learn nothing) |

Response **202** `TrialCreatedDto`, with `Cache-Control: no-store`:

```json
{
  "trialId": "uuid",
  "statusToken": "base64url, 32 bytes",
  "status": "provisioning",
  "username": "k7m2qx@trial.bookthesport.com",
  "password": "fkr7-mz9q-th4w",
  "url": "https://trial-k7m2qx.bookthesport.com/",
  "expiresAt": "2026-12-03T15:04:05.000Z"
}
```

The password and `statusToken` exist **only in this response**. The DB stores `sha256(statusToken)` and never the password. The logging interceptor must not log this response body (assert in the e2e).

Errors (`ErrorDto` codes, cs + en copy on the site):
- 400 validation;
- 400 `TRIAL_CHALLENGE_FAILED`: Turnstile rejected;
- 429 `TRIAL_LIMIT_CLIENT`: per-client cap;
- 429 `TRIAL_CAPACITY_REACHED`: global cap; the site offers the `mailto:` contact;
- 429 throttler: per-IP rate, with `Retry-After`;
- 503 `IDENTITY_UNAVAILABLE`.

### 2.3 `GET /trials/:trialId` — provisioning status

Header `x-trial-token: <statusToken>`. It goes in a header, not the query string: no secret in URLs or proxy logs. Compared with `timingSafeEqual` on the hashes. Wrong or missing token answers 404 (never 401/403, so the call does not reveal which ids exist). Response `TrialStatusDto { status: 'provisioning' | 'ready' | 'failed', url, expiresAt }`. The site polls every 1.5 s, for up to 60 s.

### 2.4 Background job

`TrialProvisioningRunner` is an in-process queue, like `DataJobRunner`. `TRIAL_PROVISION_CONCURRENCY` (default 2) runs per api replica. This is the natural backpressure when many people click at once: each visitor still gets their own centre, and the queue only orders them. Jobs are picked from `TrialSignup` rows in `provisioning` with `FOR UPDATE SKIP LOCKED`, so several replicas never take the same one.

### 2.5 Abuse caps and bot protection

All caps are checked in **one platform transaction under an advisory lock** (`trial-signup-caps`), together with the `TrialSignup` insert, so concurrent requests can never overshoot.

| guard | default (env, Joi-validated) |
|---|---|
| Throttler limiter `trial` per client IP on `POST /trials` | 5 / minute (`RATE_LIMIT_TRIAL_PER_MINUTE`); `GET` status shares the platform limiter |
| Trials per client per rolling 24 h (`clientHash`) | 3 (`TRIAL_MAX_PER_CLIENT_DAY`) |
| Trials created platform-wide per rolling hour | 60 (`TRIAL_MAX_PER_HOUR`) |
| Active trials (`provisioning` + `ready`, not expired) | 300 (`TRIAL_MAX_ACTIVE`) |
| `TRIAL_SIGNUP_ENABLED` | kill switch; `false` answers 503 `TRIAL_SIGNUP_CLOSED` and the site hides the form |

**Client identity:** the client IP comes from Express `req.ip` under the existing `TRUST_PROXY` setting. Ops must make the Hetzner reverse proxy, or Cloudflare when it proxies the api, the only trusted hop (§10). An IPv6 address is cut to its /64. **`clientHash = HMAC-SHA256(TRIAL_CLIENT_HASH_KEY, ip)`** is stored, never the IP. It is personal data at minimum and is deleted with the signup at purge.

**Bot protection: Cloudflare Turnstile** in its managed, usually invisible mode. The site is already on Cloudflare, it is free, and for nearly every visitor nobody has to click anything ("as easy as possible"). The integration is the third kind (no spec): `src/apis/turnstile/` wraps `HttpService` `POST https://challenges.cloudflare.com/turnstile/v0/siteverify`, checks `success`, `hostname ∈ TRIAL_SIGNUP_SITE_HOSTS` and `action = 'trial'`, and maps failure to 400 `TRIAL_CHALLENGE_FAILED`. If Turnstile itself is unreachable, the call **fails closed** with 503. New env vars: `TURNSTILE_SECRET_KEY` (secret), `TURNSTILE_VERIFY_URL` (pinned in stage/prod like `COMGATE_API_URL`), with MSW handlers in tests. Plus the honeypot field.

### 2.6 What the page shows

The flow has three states, all on the same page:

1. **Form:** one field "Název vašeho centra" and the button "Vytvořit zkušební centrum". Turnstile renders invisibly.
2. **Preparing:** the racket rally loader, small and quiet. No circle spinner (owner rule).
3. **Ready:**
   - username and password, each with a copy button;
   - the line "Uložte si heslo — poslat vám ho nemůžeme, nemáme váš e-mail";
   - the big button **"Otevřít moje centrum"**;
   - the expiry date.

The credentials also sit in a hidden `<form>` with `autocomplete="username"` / `"new-password"`, so the browser offers to save them. They are also stored **in the visitor's own `localStorage` on the site** (try/catch guarded), so a returning visitor sees "Vaše zkušební centrum: otevřít · přihlašovací údaje" until it expires. This is the "no dead-end dialogs" rule: what the dialog produced stays findable.

"Otevřít moje centrum" opens `https://trial-k7m2qx.bookthesport.com/#trial-login=<username>`. A fragment is never sent to a server or logged. The web strips it from the URL and calls `signinRedirect({ login_hint })`, so the visitor lands on the Keycloak page with the username filled in and pastes only the password.

Copy promises only what the system does: "14 dní, pak se centrum i data smažou".

---

## 3. Keycloak account, OTP exemption, landing

### 3.1 The account

- **Username = e-mail.** The realm has `registrationEmailAsUsername: true` and `UserAccount.email` is required and unique. Scheme: `<6-char id>@trial.bookthesport.com`. The id is lowercase Crockford base32 without `0/1/i/l/o` and is the same token as in the slug `trial-<id>`. Configure the domain as `TRIAL_ACCOUNT_EMAIL_DOMAIN`. Ops publishes a **null MX** (RFC 7505) for `trial.bookthesport.com`, so nothing addressed there is ever delivered anywhere. Reserve the slug `trial` in `reserved-slugs.ts`.
- **Password:** 12 chars from the same unambiguous alphabet, in 3 groups of 4 (`fkr7-mz9q-th4w`, about 60 bits), from `crypto.randomInt`. It meets the realm policy `length(8) and notUsername`, and with Keycloak's brute-force detector on, online guessing is hopeless.
- **Create** through a new `KeycloakAdminService.createTrialUser({ email, password, locale })`: `enabled`, `emailVerified: true` (so `verifyEmail` asks nothing), a non-temporary password credential, no required actions, and **no realm role**. The service-account client already creates and deletes users (`createUser`, `deleteUser`). This is one more call shape, not new realm permissions.

### 3.2 The OTP exemption: no realm change, checked by the api against the DB

Keycloak asks for OTP exactly when the user holds realm role `staff` (`bts browser staff role` condition, ADR-0017). **A trial account simply never holds `staff`, so Keycloak signs it in with a password, and the realm stays untouched.** There is no new realm role. A second marker in Keycloak would be a second source of truth to keep in sync, and the api re-checks `amr` anyway.

On the api side, `AccessGuard.checkTwoFactor` today demands `amr ∋ otp` for every staff route. It becomes `twoFactor || trialExempt`, where `trialExempt` is true only if **all** of these hold, read from the DB inside the guard's existing `TenantDb.run` (no extra round trip, joined with `staffReader.findActive`):

1. the resolved centre has `kind = trial`, `status = active` and `trialExpiresAt > now`;
2. the signed-in account has `UserAccount.trialCentreId = <that centre id>`;
3. the token holds **no** `staff` role. If it ever does, the normal OTP rule applies, so the exemption can only weaken a check for an account Keycloak already treats as "no OTP", never for a real staff member.

Real staff can never match: their centres are `standard`, and their accounts have `trialCentreId = NULL`. A platform admin visiting a trial still needs OTP, because their account is not that trial's account. `ActorContext.twoFactor` stays truthful (false). A new `ActorContext.trial = true` lets audit entries show "trial admin".

To keep a trial account from ever becoming staff in Keycloak:
- `StaffService.invite` refuses with 409 `TRIAL_RESTRICTED` (a) on a trial centre: no staff invitations from an anonymous trial, which would otherwise be a spam relay through our SMTP; and (b) for an account with `trialCentreId`.
- `StaffRoleReconcileTask` skips accounts with `trialCentreId` (its `where` adds `trialCentreId: null`). Otherwise it would grant `staff` to the activated trial membership and lock the visitor out with "finish setup from your invitation link".
- `recordStaffSignIn` (in `me.service.ts`) sets `activatedAt` on the first sign-in of an exempt trial admin too. Today it activates only after a 2FA sign-in.

A trial account is confined to its trial. The customer-profile creation path (first `me` call at a centre, and customer sign-up linking) refuses with 403 `TRIAL_ACCOUNT_ELSEWHERE` when `trialCentreId` is set and differs from the resolved centre. The account therefore never leaves data in a real centre, and the purge can delete it outright.

### 3.3 Landing

The web reads `#trial-login=` and starts `signinRedirect({ login_hint, state: { returnTo: START_ROUTE } })`. After sign-in, a `centre_admin` lands where staff land today (the start route). The trial admin also has a customer profile, so the customer side ("Rezervovat") works with the same session. Verify that the staff shell offers the existing link to the centre's public booking page. If it does not, add one link (W1).

`GET centre-context` gains `trial: { expiresAt } | null`, so the web shows a slim banner ("Zkušební centrum · zbývá 9 dní") and hides what a trial cannot do: staff invitations, go-live, custom domain, import, live gateway. It is an inline line, not a card (owner rule).

---

## 4. Expiry and deletion

### 4.1 What exists today

**No centre deletion path exists.** `Centre.deletedAt` is never set by any route. PLT-2 only suspends. The one bulk-delete of a centre's data is restore pass 2 (`restore.service.ts` `pass2`). It walks the catalog (`readCatalog`, every FORCE-RLS table, topologically sorted) in reverse, nulls self-references, and runs `DELETE … WHERE centre_id = $1` as `bts_platform`. It **skips the append-only tables**, the ones where `bts_platform` lacks DELETE: `audit_log_entry` and `audit_personal_data_access`. The guard triggers on imported history let only `bts_platform` with `app.platform_restore = on` through. Document bytes are deleted best-effort after the commit. Keycloak users are deleted only by the erasure path (`account-erasure-finish`).

### 4.2 Lifecycle

| moment | effect |
|---|---|
| `trialExpiresAt` (created + 14 d) | `TrialExpiryTask` sets `status = suspended` (the PLT-2 mechanism and its resolver invalidation), and logs out the trial account's sessions (`logoutUser`). The trial's web host shows a "Zkušební období skončilo" page with the contact line, which the existing suspended-centre handling serves. |
| `trialExpiresAt + TRIAL_PURGE_GRACE_DAYS` (default **3**) | `TrialPurgeTask` deletes everything (§4.3). The grace exists only so that "I want to keep it", sent on day 14, can still be converted. The owner can set it to 0. |
| `failed` signups | purged on the next run, with no grace |

**Cron (three-part pattern):**
- `src/platform/cron/trial-lifecycle.task.ts`, one task doing both expire and purge, each centre separately so that one failure never blocks the rest;
- `src/cron/trial-lifecycle.ts` with `runTask(TrialLifecycleTask)`;
- the deployment's scheduled entry, **hourly**: `command: ["node", "dist/cron/trial-lifecycle.js"]`.

The task exits non-zero when any centre failed, so the scheduler shows the run as failed and the next run retries, as `StaffRoleReconcileTask` does.

### 4.3 Purge of one trial (idempotent, each step resumable)

1. **Guard:** re-read under `FOR UPDATE` that `kind = trial`, `status = suspended` and `trialExpiresAt + grace < now`, or that the signup is `failed`. Otherwise skip. This is the only place that decides "deletable", and real centres can never pass it.
2. **Keycloak:** `logoutUser` + `deleteUser` for every account with `trialCentreId = centreId` (404 counts as done). Then `removeWebRedirectHosts(hosts)`, a new sibling of `ensureWebRedirectHosts` under the same session lock and read-merge-write, so the web client's redirect list does not grow forever. Customers who signed up for real on a trial site keep their global account (only their profile in the trial goes), exactly as today's model separates the account from the profile.
3. **Storage keys** of the centre's documents are collected.
4. **One platform transaction:**
   - set `app.trial_purge = on`; guard triggers that honour `app.platform_restore` also honour `app.trial_purge`, *only* for a centre with `kind = trial`;
   - run the catalog delete loop, **extracted from restore pass 2 into a shared `deleteCentreRows(tx, catalog, centreId)`** in `src/platform/snapshots/` (moved, not copied);
   - delete the two append-only tables through a new **SECURITY DEFINER function `app_trial_purge_append_only(centre uuid)`**. It is owned by the migration owner, with EXECUTE granted to `bts_platform` only. It raises unless the centre row is `kind = trial` and past expiry plus grace. This is the existing pattern for privileged writes (`app_account_erasure`, `app_sync_user_account`), and it keeps "append-only" true for every real centre;
   - delete the trial accounts' `identity_user_account` rows, via an `app_trial_purge_accounts(centre uuid)` definer function or `bts_platform` directly; verify the grant at implementation;
   - delete the `centre` row and the `TrialSignup` row;
   - write a `recordPlatform` audit entry `{ entityType: 'Centre', action: 'trial_purged', slug }`, with no name and no personal data.
5. **After commit:** delete the files (best effort, as restore does) and invalidate the resolver.

Trials never get snapshots (`SnapshotService` refuses `kind = trial`), so `platform_centre_snapshot` and `platform_centre_restore` rows never block the centre delete.

### 4.4 Conversion (out of scope; what it would need)

1. A platform route `POST /platform/centres/:id/convert-trial { slug, firstAdminEmail, keepSampleData: boolean }`.
2. `kind → standard`, `trialExpiresAt → NULL` (the CHECK flips with it), and the slug renamed from `trial-x` to the real one, with web hosts re-registered and the old hosts removed.
3. A real `centre_admin` invited through the normal invitation path (OTP enrolment). The trial account is deactivated and later purged, never promoted, because promoting would have to add `staff` and OTP to a password-only account.
4. With `keepSampleData = false`, a "clear sample data" step that deletes rows created before `TrialSignup.readyAt`. The sample writer must therefore keep the provisioning instant, which it does as `readyAt`. With `true`, the bookings stay, but the test-simulator money must be taken back as `TestMoneyWalk` does at go-live (ADR-0126).
5. The trial gateway account archived. The real Comgate account goes through the existing go-live flow.
6. The trial restrictions (mail suppression, invitation refusal) lift by themselves once `kind = standard`.

---

## 5. Data model (ERD delta)

### 5.1 Schema

```prisma
enum CentreKind {
  standard
  trial
  @@map("centre_kind")
}

enum TrialStatus {
  provisioning
  ready
  failed
  @@map("trial_status")
}

model Centre {
  // … existing …
  /// Self-service trial (PLT-5): `trial` centres are anonymous, sample-filled and purged after expiry.
  /// Hand-SQL: CHECK centre_trial_expiry ((kind = 'trial') = (trial_expires_at IS NOT NULL)).
  kind           CentreKind  @default(standard)
  trialExpiresAt DateTime?   @map("trial_expires_at") @db.Timestamptz(3)
  trialAccounts  UserAccount[] @relation("TrialAccounts")
  trialSignup    TrialSignup?
}

model UserAccount {
  // … existing …
  /// Set only for an account created by a trial signup: it may act only in this centre, without OTP (ADR draft T2).
  trialCentreId String? @map("trial_centre_id") @db.Uuid
  trialCentre   Centre? @relation("TrialAccounts", fields: [trialCentreId], references: [id], onDelete: Restrict)
  @@index([trialCentreId])
}

/// Platform-level (not tenant): one anonymous trial request and its provisioning state. Deleted with its centre.
model TrialSignup {
  id              String      @id @default(uuid(7)) @db.Uuid
  centreId        String?     @unique @map("centre_id") @db.Uuid
  status          TrialStatus @default(provisioning)
  /// HMAC-SHA256(TRIAL_CLIENT_HASH_KEY, client IP or IPv6 /64): the per-client cap, never the IP itself.
  clientHash      Bytes       @map("client_hash")
  statusTokenHash Bytes       @map("status_token_hash")
  centreName      String      @map("centre_name")
  language        Language
  slugToken       String      @unique @map("slug_token")
  keycloakSubject String?     @unique @map("keycloak_subject")
  failureCode     String?     @map("failure_code")
  readyAt         DateTime?   @map("ready_at") @db.Timestamptz(3)
  centre          Centre?     @relation(fields: [centreId], references: [id], onDelete: Cascade)

  // audit block — copy verbatim into every model
  createdAt DateTime  @default(now()) @map("created_at")
  updatedAt DateTime  @updatedAt @map("updated_at")
  deletedAt DateTime? @map("deleted_at")
  updatedBy String?   @map("updated_by")

  @@index([clientHash, createdAt])
  @@index([status, createdAt])
  @@map("platform_trial_signup")
}
```

**Hard vs soft delete:** `TrialSignup`, the trial `Centre` and the trial `UserAccount` are **hard-deleted** at purge. The whole point is that the data is gone, and nothing user-managed outlives the trial. `TrialSignup` is not in `SOFT_DELETE_MODELS`.

### 5.2 Migrations (one logical change each; generated, with the documented hand-SQL exceptions)

1. `trial_centres`: the `CentreKind` and `TrialStatus` enums; `centre.kind` and `trial_expires_at`; `identity_user_account.trial_centre_id`; `platform_trial_signup`. Hand-SQL: CHECK `centre_trial_expiry`; partial index `centre_trial_expiry_idx ON centre (trial_expires_at) WHERE kind = 'trial'`; `GRANT SELECT, INSERT, UPDATE, DELETE ON platform_trial_signup TO bts_platform` and `REVOKE ALL … FROM bts_app` (platform-level, like `centre`).
2. `trial_purge_functions`: the SECURITY DEFINER `app_trial_purge_append_only(uuid)` (and the accounts one if needed), with `REVOKE EXECUTE FROM PUBLIC` and `GRANT EXECUTE TO bts_platform`. The guard-trigger functions that test `app.platform_restore` gain the `app.trial_purge` branch, with `CREATE OR REPLACE` per function. Also the trigger that refuses `payment_gateway_account.provider = 'trial_simulator'` on a non-trial centre.
3. `trial_simulator_provider`: `ALTER TYPE payment_provider ADD VALUE 'trial_simulator'`. A separate migration, because PostgreSQL cannot use a new enum value in the same transaction.

Rollout risk is low: additive columns with defaults, a new table and new functions. Existing centres get `kind = standard`. Roll-forward only.

### 5.3 ERD delta (`docs/erd.md`, landed by `api-dev` in the same commit as the schema)

```mermaid
erDiagram
  Centre ||--o{ UserAccount : "trial accounts (trialCentreId)"
  Centre |o--o| TrialSignup : "provisioned by"
  Centre {
    CentreKind kind "standard | trial; CHECK trial iff trialExpiresAt"
    timestamptz trialExpiresAt "nullable; set iff kind = trial"
  }
  UserAccount {
    uuid trialCentreId FK "nullable; trial-only account"
  }
  TrialSignup {
    uuid id PK
    uuid centreId FK,UK "nullable until provisioned"
    TrialStatus status
    bytes clientHash "HMAC of client IP"
    string slugToken UK
    string keycloakSubject UK "nullable"
  }
```

`Entities` row to add:

| Entity | Table | Purpose | Spec |
|---|---|---|---|
| TrialSignup | `platform_trial_signup` | One anonymous trial request: provisioning state, per-client cap key, status-poll token hash; deleted with its centre | PLT-5 |

`Enums` to add: `CentreKind` (standard, trial) and `TrialStatus` (provisioning, ready, failed). `PaymentProvider` gains `trial_simulator`. A new `## Design choices` line: "Trial centres are ordinary tenants with `kind = trial`; the only extra state is platform-level (`TrialSignup`, `UserAccount.trialCentreId`). No ERD entity is removed."

---

## 6. Security review

Anonymous requests create tenants and identities, so every abuse path is listed here with its guard.

| # | Threat | Guard |
|---|---|---|
| S1 | Mass creation exhausts DB, Keycloak or disk | Turnstile; honeypot; per-IP throttler; per-client 24 h cap; hourly and active global caps under an advisory lock; bounded job concurrency; kill switch; purge of failed signups. Disk: a per-trial document quota of `TRIAL_DOCUMENT_QUOTA_MB` (default 20), checked in the upload path; import refused in trials. |
| S2 | The OTP exemption leaks to real staff | Exemption needs `centre.kind = trial` **and** `account.trialCentreId = centre.id` **and** no `staff` role. Trial accounts can never be invited (409) and are skipped by the reconcile. Real centres can never become `trial` (no route sets `kind`; conversion only goes trial → standard). Required e2e: real centre + no OTP → 403; trial account at another trial or a real centre → 404/403. |
| S3 | A trial account used outside its trial | Customer profile creation refused elsewhere (403 `TRIAL_ACCOUNT_ELSEWHERE`); staff membership impossible; purge deletes the account. |
| S4 | Spam relay through our mail (invites, booking mails to customers the trial admin types in, receipts, reminders) | `notifications-send` marks every outbox row of a `kind = trial` centre `suppressed` (a new `NotificationOutcome` value, or the existing "skipped" outcome if one fits) and sends nothing. Staff invitations refused. Keycloak mails to `@trial.bookthesport.com` go nowhere (null MX). |
| S5 | Phishing or brand abuse on our domain (`bookthesport.com` subdomain, free-text name, editable site texts and photos) | The slug is random and never chosen by the visitor; there are no custom domains in trials. Every public page of a trial carries a fixed, non-removable "Zkušební ukázka BookTheSport — není to skutečné sportoviště" ribbon. Trial hosts serve `X-Robots-Tag: noindex` and are left out of any sitemap. Only the test simulator handles payments, so no real money can be taken. The platform console lists trials and can suspend one at once (PLT-2). |
| S6 | Real money in a trial | Simulator provider only on trial centres (trigger + service guard); go-live and live-switch refused; `PAYMENTS_LIVE_ALLOWED` ignored for trials. |
| S7 | Credentials exposed | Returned once over HTTPS with `no-store`; never stored (only Keycloak has the hash); never logged (e2e asserts the logged line has no password). Kept on the visitor's side only in their own `localStorage`. The username goes in a fragment, never a query. 60-bit passwords plus Keycloak brute-force detection. |
| S8 | Status-poll enumeration | uuid id plus a 256-bit token in a header, compared with `timingSafeEqual`; 404 for anything wrong. |
| S9 | Client IP spoofing defeats the per-client cap | `TRUST_PROXY` set to exactly the Hetzner proxy (and Cloudflare ranges if Cloudflare fronts the api); never trust `X-Forwarded-For` from the internet. The global caps hold even if the per-IP cap is evaded. |
| S10 | Purge deletes a real centre | The deletable guard sits in one place and runs under `FOR UPDATE`. The SECURITY DEFINER function re-checks `kind = trial` and expiry inside the DB. The trigger bypass `app.trial_purge` is honoured only for trial centres. E2e: invoking the purge for a standard centre deletes nothing and raises. |
| S11 | Personal data | The visitor gives none. Any real customers who sign up at a trial get their profile deleted at purge. `clientHash` is the only personal data held, and it is deleted at purge. XC-20 stays: trials are tenants like any other, and platform admins see configuration only. The site's privacy notice must mention the trial (owner, §12). |
| S12 | Keycloak web-client redirect list grows without limit | `removeWebRedirectHosts` at purge; the active cap bounds it to about 300 × base domains; `WebHostsEnsureTask` keeps working (trials are not deleted until purged). |
| S13 | CORS misconfiguration | Route-scoped, explicit origin allowlist, no credentials. Other routes keep sending no CORS headers (e2e asserts). |
| S14 | Cross-trial data (many visitors at once) | Existing forced RLS per centre (ADR-0010); ids per trial from `uuidv5(centreId, …)`; no shared sample rows. The tenancy invariants spec already covers new tables. E2e: two trials provisioned concurrently, each admin sees only their own customers and bookings. |

**Security test plan (e2e, `createTestApp()`, MSW for Keycloak admin and Turnstile):**
- `POST /trials`: 201/202 happy path; 400 whitelist (an unknown field answers 400); 400 name too short, too long or with control characters; 400 Turnstile `success:false` or wrong hostname; 503 when Turnstile is unreachable; honeypot answers a fake 202 and creates no row; 429 per client after 3; 429 capacity at `TRIAL_MAX_ACTIVE`; 429 throttler; 404 on a centre host (only `PLATFORM_HOST` serves it); CORS preflight from an allowed origin passes and from another origin gets no ACAO header.
- `GET /trials/:id`: 404 without a token, with a wrong token, or for another trial's id.
- Access: the trial admin without OTP gets 200 on staff routes of their own trial; 403 `TWO_FACTOR_REQUIRED` for a real centre's admin without OTP (unchanged); a trial admin at another trial gets 404; at a real centre as a customer, 403 `TRIAL_ACCOUNT_ELSEWHERE`; a token with `staff` role plus trial account and no OTP gets 403; an expired or suspended trial gets the suspended answer.
- Restrictions: invite, go-live, live switch, custom domain, import and snapshot on a trial answer 409 `TRIAL_RESTRICTED`; the reconcile never grants `staff` to a trial account.
- Mail: a booking in a trial leaves its outbox row `suppressed`, with zero SMTP sends.
- Purge: an expired trial past grace leaves zero rows in every catalog table for it, deletes its Keycloak user (MSW asserts the DELETE), removes its hosts, and deletes the centre and signup rows; a standard centre passed to the purge raises and deletes nothing; a trial inside grace is untouched.

---

## 7. Module boundaries (dependency-cruiser rules to add in `api/.dependency-cruiser.cjs`)

- `trials-public-surface`: from `^src/(?!platform/trials/)` to `^src/platform/trials/(?!trials\.module\.ts$|trial-access\.port\.ts$)`. Only the module and the access port (what `AccessGuard`, `StaffService` and the reconcile ask: "is this an exempt trial admin", "is this a trial centre") are reachable from outside.
- `trial-sample-writer-only-from-provisioning-and-seed`: from `^src/(?!platform/trials/)` to `^src/platform/trials/sample/`. The seed (`prisma/seed/`) may import it.
- `turnstile-only-from-trials`: from `^src/(?!platform/trials/|apis/turnstile/)` to `^src/apis/turnstile/`.

The existing `platform-module-leaf` and `platform-db-private` rules apply unchanged. Check that the trials folder sits within them.

---

## 8. Tests and seeds

- New e2e specs:
  - `api/test/platform/trials/trial-signup.e2e-spec.ts` (endpoint, caps, CORS, Turnstile);
  - `trial-provisioning.e2e-spec.ts` (the sample: bookings exist on the centre-local yesterday, today and tomorrow relative to an injected `now`; all module flags; the admin's customer profile; the gateway account `trial_simulator`; two concurrent provisionings isolated);
  - `trial-access.e2e-spec.ts` (§6 access cases);
  - `trial-lifecycle.e2e-spec.ts` (expire, purge, grace, standard centre untouched);
  - `trial-gateway.e2e-spec.ts` (pay, decline, refund through the simulator; refused on a standard centre).
- MSW handlers: Keycloak admin `POST /users`, `DELETE /users/:id`, `POST /users/:id/logout`, client GET/PUT for redirect URIs; Turnstile `siteverify`.
- Dev realm: none needed; trial users are created at runtime. `.wiki/dev-environment.md` documents `TRIAL_*` env defaults and the site origin for local runs (via `/wiki-sync`).
- `e2e/affected-map.json`: add `api/src/platform/trials/**`, `api/src/apis/turnstile/**`, `api/src/auth/authorization/access.guard.ts` (already high-risk if present) and `web/src/features/trial-payment/**` to `highRiskPaths`. Add `api/src/platform/trials/sample/**` to `foundations`, since `seed:demo` depends on it.
- Playwright (QE, `e2e/web/specs/trial.spec.ts`): site form, then credentials shown, then open, then Keycloak login with the prefilled username, then the calendar shows today's sample bookings, then book as a customer, then pay with the test page.

---

## 9. Task breakdown

Risk levels per CLAUDE.md "Risk-scaled checks" (high = money, sign-in, permissions, personal data, migrations, tenancy). Sizes: S ≤ ½ day, M ≈ 1 day, L ≈ 2–3 days of agent work.

| # | Workspace | Task | Size | Risk | Real-runtime acceptance evidence |
|---|---|---|---|---|---|
| A1 | api | Schema + migrations §5 (enums, columns, `TrialSignup`, CHECK, index, grants, definer functions, trigger branches, `trial_simulator` value) + `docs/erd.md` delta in the same commit | M | **high** (migration, tenancy) | `npm run migrations:run` on the dev PostgreSQL; `psql` shows `centre.kind` default `standard` for every existing centre and `\df app_trial_purge*` owned by the owner with EXECUTE for `bts_platform` only |
| A2 | api | Extract `CentreFactory` from `PlatformCentresService.create`; no behaviour change | S | medium | `curl` as `test-platform-admin` (OTP token) `POST /platform/centres` → 201 and the new centre has its group, settings, policy and series |
| A3 | api | Move the seed's composition helpers into `src/platform/trials/sample/` with an id factory; `seed:demo` imports them (same output); `trial-sample.ts` definition; `TrialSampleWriter` | **L** | **high** (money, ledger) | `npm run seed:demo` reseeds the 10 demo centres unchanged (row counts equal before and after); a trial provisioned at runtime shows bookings for yesterday, today and tomorrow in `GET /calendar` as its admin |
| A4 | api | Trial access: `TrialAccessPort`, `AccessGuard` exemption, `recordStaffSignIn` activation, invite refusal, reconcile skip, customer-profile confinement, `TRIAL_RESTRICTED` on go-live, live switch, custom domain, import and snapshots; `ActorContext.trial` | M | **high** (sign-in, permissions) | Real Keycloak password sign-in of a trial account → `curl` staff route → 200; same token at another centre → 404; `test-centre-admin` token without OTP → 403 `TWO_FACTOR_REQUIRED` |
| A5 | api | `POST /trials`, `GET /trials/:id`, route CORS, `trial` limiter, caps under an advisory lock, `src/apis/turnstile/`, `createTrialUser`, `TrialProvisioningRunner` + boot sweep, config (Joi + `AppConfigService` + `.example.env` + `test/config/.env.test`) | **L** | **high** (anonymous account and tenant creation) | `curl -H 'Origin: http://localhost:8788' -X POST http://platform.localhost:8080/trials` (Turnstile test secret `1x0000000000000000000000000000000AA` in dev) → 202 with credentials; poll → `ready`; sign in with those credentials through the web |
| A6 | api | `TrialLifecycleTask` (expire + purge), `deleteCentreRows` extracted from restore pass 2, `removeWebRedirectHosts`, `src/cron/trial-lifecycle.ts` | M | **high** (deletion, personal data) | Set `trial_expires_at` in the past on a dev trial, run `node dist/cron/trial-lifecycle.js` twice (expire, then after grace forced to 0, purge) → zero rows for that centre id across the catalog, Keycloak user gone (admin console), redirect URIs gone |
| A7 | api | Mail suppression for trial centres in `notifications-send`; `centre-context.trial`; document quota; `noindex` header on trial hosts | S | medium | Book in a trial as its admin → Mailpit receives nothing, outbox row `suppressed`; `curl -I` a trial host shows `X-Robots-Tag: noindex` |
| A8 | api | `trial_simulator` provider behind the gateway port, `POST /trial-gateway/payments/:ref/outcome`, trigger + service guard, go-live refusal | M | **high** (money) | As the trial admin (customer side), pay a booking online → simulator page → "Pay" → booking paid, receipt issued; the same provider on `jih` refused |
| W1 | web | `#trial-login` → `signinRedirect({ login_hint })`; trial banner from `centre-context`; hide restricted actions; ensure a link from staff to the customer booking page; public-page trial ribbon | S | low | `agent-browser`: open the trial URL with the fragment → Keycloak shows the username filled in → sign in → banner shows days left |
| W2 | web | Test payment page `/pay/test/:ref` (Pay / Decline / Cancel), racket loader on waiting buttons | M | **high** (money flow) | `agent-browser`: book, pay online, simulator page, Pay, back on the booking as paid |
| W3 | web | Platform console: trial badge and filter (trials hidden from the default list), active trial count in the summary line | S | low | `agent-browser` as `test-platform-admin`: the list hides trials by default; the filter shows them |
| S1 | site | Big "Vyzkoušet zdarma" button in the hero (cs + en); trial section with one field, Turnstile, the three states, copy buttons, password-save form, `localStorage` return card, racket loader | M | medium (credential display) | Pages preview (`wrangler pages dev`) against the dev api: create, ready, open; `localStorage` card on reload |
| K1 | keycloak | **No realm change.** Verify that the service-account client can delete users and log them out (it can: erasure uses it); document it | S | low | Admin API call log from A5/A6 runs |
| O1 | ops | Wildcard DNS `*.bookthesport.com` and a wildcard TLS certificate on the Hetzner proxy; null MX for `trial.bookthesport.com`; `TRUST_PROXY` set to the proxy hop; env vars (`TRIAL_*`, `TURNSTILE_*`, `TRIAL_SIGNUP_ORIGINS`, `TRIAL_CLIENT_HASH_KEY`); hourly scheduled `trial-lifecycle`; Turnstile widget keys in the site build | S | medium | `dig MX trial.bookthesport.com` shows `0 .`; `curl` a fresh `trial-…` host → 200 with a valid certificate |
| Q1 | e2e | QE Playwright `trial.spec.ts` (site to booking to payment) | M | medium | committed spec green against the real stack |

Order: A1 → A2 → (A3 ∥ A4) → A5 → A6 ∥ A7 → A8 → W1/W2/W3 ∥ S1 → O1 → Q1. A3 and A5 are the long poles. The trial is usable without A8 (online payments then show as not yet available in the trial) if A8 needs to come later.

---

## 10. Rollout

- The migrations are additive. Deploy order: api (migrations + routes behind `TRIAL_SIGNUP_ENABLED=false`), then ops (DNS, TLS, env, cron), then switch on, then publish the site (the button appears only when `GET /trials/config` answers `enabled: true`; or ship the site after enabling).
- Stage first (XC-22): a stage trial host under the stage wildcard. Rehearse purge on stage with `TRIAL_PURGE_GRACE_DAYS=0` and a short expiry override (`TRIAL_LIFETIME_DAYS`, default 14, stage-only lower values allowed).
- Monitoring: log codes `TRIAL_CREATED`, `TRIAL_READY`, `TRIAL_FAILED`, `TRIAL_EXPIRED`, `TRIAL_PURGED` and `TRIAL_PURGE_FAILED` (Sentry capture), with no names and no IPs.

---

## 11. Proposed spec requirement (for `/generate-spec` or `/change-request`)

- **PLT-5 (P1; owner 2026-11-19)** A visitor to the BookTheSport website starts a free trial by typing only the centre's name. Within seconds they get their own trial centre with sample sports, courts, price lists, products, customers and bookings around today, all modules on and online payments in test mode, plus login details shown on screen. They administer it and can book in it as a customer. A trial asks for no e-mail and no two-factor sign-in, sends no e-mail, can never take real money, and is deleted with all its data and its login 14 days after creation unless converted to a real centre. Many visitors can start trials at once; each sees only their own data.

---

## 12. Questions only the owner can answer

1. **Payments in the trial:** the built-in test payment page (recommended; no third party, works now), or a BookTheSport Comgate merchant account used in Comgate's test mode (needs a Comgate contract)?
2. **Privacy notice:** the site's privacy text must state that a trial stores a keyed hash of the visitor's IP and whatever they type into the trial, and deletes both after the trial. Wording and legal sign-off are the owner's.
3. **Cloudflare Turnstile widget:** creating the widget in the Cloudflare dashboard (site key + secret) is an account action only the owner can take.

Decided here (owner may veto): 3 days suspended grace before deletion; caps 3 per client per day, 60 per hour, 300 active; trial language from the site page; trials hidden from search engines; staff invitations, import, custom domain and go-live disabled in trials.
