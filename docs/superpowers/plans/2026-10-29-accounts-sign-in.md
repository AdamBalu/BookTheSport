# Accounts and sign-in Implementation Plan

**Status:** LOCKED (2026-10-29)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Customers sign up once and get a profile per centre; staff sign in with two factors and are authorised per centre from the api database; the placeholder roles and the demo module are gone.

**Architecture:** Keycloak owns the login (password, verified e-mail, OTP for the realm role `staff`, a FreeMarker theme in the base design). The api mirrors the identity into `UserAccount` through a SECURITY DEFINER function, creates the per-centre `CustomerProfile` with consents in an in-app onboarding step, and authorises every route through one global `AccessGuard` that reads `StaffMember` per request (deny by default, foreign centre → 404, no OTP → 403). Staff are invited through the Keycloak admin API outside the request transaction.

**Tech Stack:** Keycloak 26.4 (custom flows, `oidc-amr-mapper`, FreeMarker theme), Mailpit, NestJS 11 + Prisma 7, `libphonenumber-js`, React 19 + MUI 9 + react-oidc-context, Playwright.

**Spec:** [`docs/superpowers/specs/2026-10-29-accounts-sign-in-design.md`](../specs/2026-10-29-accounts-sign-in-design.md) (binding: scope, identity model, contract §6, schema §7, web §8, tasks §9, ADR drafts §10), card [`.wiki/features/accounts-sign-in.md`](../../../.wiki/features/accounts-sign-in.md), `docs/spec.md` §2, §4.2, `docs/erd.md` (approved).

## Global Constraints

- Effective fidelity: **strict**. Canonical visual: `docs/html/files/mockups.html#screen-sign-in`, `#screen-account-profile`, `#screen-admin-staff`. The only approved deviations are design §5 (no centre branding on Keycloak pages; phone and consents move to in-app onboarding; return-target card later) and §8 (appearance remembered on the device; profile sections owned by other cards omitted) — each recorded below under Implementation notes.
- ADR-0003, ADR-0008 (claim only by verified e-mail; phone match = hint only), ADR-0009, ADR-0010, ADR-0014 apply. New tenant tables follow the "Tenant tables in migrations" pattern.
- Schema changes update `docs/erd.md` in the same commit (design §7 delta, Design choices 21–23), never line 3.
- Test users: password = username; staff OTP raw secret `bts-dev-totp-<username>`; codes from `npm run -s totp -- <user>` in `e2e/`. `realmReusableOtpCode=true` is dev only.
- No raw `#hex`/px in components; all copy through `t()` in cs + en; touch targets ≥ 44 px; `npm run verify` green per touched workspace; no suppressions to get green.
- Dev servers are started bounded (`timeout N …`); agents cannot stop processes. Ports 8080/8090/8092/5173/4173 may be held by strays — use free ports and `API_PROXY_TARGET` / `E2E_HOST_RESOLVER_RULES` as in `.wiki/dev-environment.md`.
- Conventional Commits, stage only your own paths (agents share one index — use `git commit -- <paths>`), never `--no-verify`, never push (the orchestrator pushes).

## Review Focus

1. **Stale staff session after deactivation** — a deactivated member with a still-valid token must get 404 on the next request. Test owner: T3 (`access.e2e-spec.ts`: deactivate row, same token → 404).
2. **Token without `email_verified` hitting onboarding twice / race** — two concurrent `POST /me/profile` for the same account at one centre must yield one profile and a 409 PROFILE_EXISTS, never two. Test owner: T4 (`me.e2e-spec.ts`: second call → 409; unique `(centre_id, user_account_id)` holds).
3. **E-mail case and whitespace** — `Klara@Example.com ` at sign-up must still claim the desk profile `klara@example.com` and must not create a duplicate UserAccount. Test owner: T4 (claim with mixed-case token e-mail).
4. **Invite of an e-mail that is already a customer at this centre** — the existing Keycloak user is reused, gets `staff`, and keeps their customer profile. Test owner: T5 (`staff.e2e-spec.ts` existing-customer case).
5. **Open redirect after sign-in** — `state.returnTo` of `//evil.test` or `https://evil.test` lands on `/`. Test owner: T7 (`oidc.test.ts`).

---

### Task 1 (api-dev): Keycloak realm and dev stack

**Files:** design §9 T1 — `keycloak/realm-export.json`, `docker-compose.yml` (Mailpit), `e2e/support/totp.ts`, `e2e/scripts/totp.ts`, `e2e/package.json` (`totp` script), `e2e/knip.json`.

**Interfaces:**
- Produces: realm roles `staff`, `platform_admin`; flows `bts browser`, `bts direct grant`; `amr` claim in access tokens (`otp` after OTP); confidential client `bookthesport-api-admin` (dev secret `bookthesport-api-admin-dev-secret`); users with fixed ids per design §4 table; `totp(secret: string, now?: Date): string` in `e2e/support/totp.ts`; Mailpit SMTP `mailpit:1025`, UI `localhost:8025`.

- [ ] **Step 1: Probe** in the running Keycloak (admin console / REST): `amr` contents after browser login, SSO-cookie re-login and password grant with `totp`; whether `prompt=create` opens registration; whether the service account can grant realm role `staff`. Record results under Implementation notes; switch to the LoA/`acr` fallback (design §4) if `amr` lacks `otp`.
- [ ] **Step 2: Write** `e2e/support/totp.ts` with a test vector check (RFC 6238 SHA1 vector `12345678901234567890` at T=59 → `287082` for 6 digits) in a node script run by `npm run -s totp -- --self-test`.
- [ ] **Step 3: Realm export** per design §4/§6 (build flows in the console, export, paste — design R2); compose Mailpit; `docker compose up -d --force-recreate keycloak`.
- [ ] **Step 4: Verify** — password grant test-reception without `totp` → `invalid_grant`; with `totp` → token with `amr` ⊇ `otp`; test-customer → token without OTP; client_credentials token for `bookthesport-api-admin` lists users by e-mail; Mailpit UI on 8025. `npm run verify` in `e2e/` green.
- [ ] **Step 5: Append notes, commit** `feat(keycloak): staff 2fa flows, test identities and mailpit`.

### Task 2 (api-dev): schema, migrations, seed, ERD

**Files:** design §9 T2 — `api/prisma/schema.prisma`, migrations `…_identity_accounts`, `…_drop_demo_item`, `api/prisma/seed/identities.seed.ts`, `api/prisma/seed/index.ts`, `api/test/tenancy/tenancy-invariants.e2e-spec.ts`, `docs/erd.md`.

**Interfaces:**
- Produces: models `UserAccount`, `StaffMember`, `CustomerProfile`, `Person`, `ConsentRecord`, `CentreSite.termsVersion`; enums `StaffRole`, `PersonRelation`, `ConsentKind`, `ConsentSource` (design §7 verbatim); SQL `app_sync_user_account(subject text, email text, first text, last text) RETURNS uuid`; sequence `customer_number_seq` from 100001; `TEST_IDENTITIES: Record<TestUsername, { subject: string; email: string }>` exported from the seed.

- [ ] **Step 1: Extend the invariants spec** (new tables RLS-shaped; function SECURITY DEFINER with fixed search_path, EXECUTE only for bts_app/bts_platform; bts_app has no write on `identity_user_account`, no UPDATE/DELETE on `customer_consent`) → run, FAIL.
- [ ] **Step 2: Schema + migrations** per design §7 (generated + hand-SQL block); drift check empty.
- [ ] **Step 3: Seed** per design §7 (fixed subjects matching T1 ids; test-claimer desk profile reset each run) → run twice, identical counts.
- [ ] **Step 4: `npm run verify`** green. Keep the `DemoItem` model and its `demo_item` allowlist entry; migration B and the model removal belong to Task 3.
- [ ] **Step 5: Real PostgreSQL** psql transcript as bts_app (INSERT into `identity_user_account` denied; `SELECT app_sync_user_account(…)` ok; UPDATE `customer_consent` denied) + seed counts.
- [ ] **Step 6: ERD** delta + Design choices 21–23, line 4 `Last updated: <date> — accounts-sign-in`. Append notes, commit `feat(api): identity and customer profile schema`.

### Task 3 (api-dev): authz core, demo removal

Depends on Task 2 (and Task 1 for runtime checks).

**Files:** design §9 T3, plus migration `…_drop_demo_item` and removal of the `DemoItem` model (moved from Task 2).

**Interfaces:**
- Produces: `Access.signedIn()`, `Access.staff(minRole: StaffRoleEnum)`; `AccessGuard` (4th global guard); `StaffAccessReader.findActive(tx, subject: string): Promise<{ staffMemberId: string; role: StaffRoleEnum; canRefund: boolean; canExport: boolean } | null>`; `ActorContextStore.get(): { subject; email; emailVerified; twoFactor; platformAdmin; staff: {…} | null }`; `ErrorCode` additions (design §6 list); test utils `getAuthHeader(identity: TestUsername, opts?: { twoFactor?: boolean; emailVerified?: boolean })`, `expectStaffProtected(app, method, url, { minRole })`.

- [ ] **Step 1: Write failing specs** `test/auth/access.e2e-spec.ts` (matrix: 401 no/garbage token; 404 customer, platform admin, foreign-centre staff, deactivated member incl. Review Focus 1; 403 TWO_FACTOR_REQUIRED without `otp`; 403 FORBIDDEN reception on admin probe) and `test/auth/route-access-inventory.e2e-spec.ts` (every route has `@Public` or `Access.*`).
- [ ] **Step 2: Implement** guard, decorators, reader, CLS store, JWT fields; delete roles/demo (api `src/demo`, `test/demo`, model, migration B); remove the `demo_item` allowlist entry from the invariants spec.
- [ ] **Step 3: `npm run verify`** green; `openapi.json` regenerated (demo paths gone, new ErrorCode values).
- [ ] **Step 4: Runtime** — `curl -H 'Host: jih.localhost' :<port>/health` 200; `/me` without token 401 (route lands in T4; until then any `Access.signedIn` probe is test-only, state it).
- [ ] **Step 5: Append notes, commit** `feat(api): declarative access guard and staff authorisation`.

### Task 4 (api-dev): identity and customer module

Depends on Task 3. Parallel with Task 5.

**Files:** design §9 T4.

**Interfaces:**
- Produces: routes and DTOs of design §6 rows `GET /me`, `POST /me/profile`, `PATCH /me/profile`, `PUT /me/consents/marketing`, `POST /customers/walk-in`; `UserAccountService.sync(tx, token: AuthenticatedUser): Promise<string>` (account id) in `src/identity/`; `normalizePhone(raw: string, region: 'CZ' | 'SK'): string` and `phoneRegionFor(centre): 'CZ' | 'SK'` in `src/customer/phone.ts`.

- [ ] **Step 1: Failing specs** `test/customer/me.e2e-spec.ts` and `walk-in.e2e-spec.ts` per design §9 T4 accept list, plus Review Focus 2 (second POST → 409 PROFILE_EXISTS) and 3 (mixed-case token e-mail claims `klara@example.com`-style desk profile, one UserAccount).
- [ ] **Step 2: Implement**; add `libphonenumber-js`.
- [ ] **Step 3: `npm run verify`** green; `openapi.json` regenerated.
- [ ] **Step 4: Runtime** — the curl list of design §9 T4 with real Keycloak tokens (TOTP for test-reception).
- [ ] **Step 5: Append notes, commit** `feat(api): me, onboarding with consents and walk-in profiles`.

### Task 5 (api-dev): staff module and Keycloak admin

Depends on Task 3. Parallel with Task 4.

**Files:** design §9 T5.

**Interfaces:**
- Produces: routes `GET/POST /staff`, `PATCH /staff/{staffMemberId}`, `POST /staff/{staffMemberId}/invitation` (design §6); `@ManualTenantTransaction()`; `StaffService.invite(centreId: string, input: InviteStaffInput): Promise<StaffMemberDto>` (reused by PLT-1); `KeycloakAdminService` methods `findUserByEmail`, `createUser`, `getUser`, `hasOtpCredential`, `grantStaffRole`, `sendSetupEmail`.

- [ ] **Step 1: Failing spec** `test/staff/staff.e2e-spec.ts` per design §9 T5 accept list incl. Review Focus 4 (existing customer invited keeps profile) and a probe that no request transaction is open during Keycloak calls.
- [ ] **Step 2: Implement** module, client (MSW mock asserts client_credentials body + Bearer), config keys, depcruise rules.
- [ ] **Step 3: `npm run verify`** green; `openapi.json` regenerated (coordinate with T4: whoever commits second regenerates on top).
- [ ] **Step 4: Runtime** — as test-centre-admin with TOTP: invite `qa-invite-<ts>@example.com` (Mailpit shows the mail, Keycloak user has `staff`), PATCH refund, GET list; test-reception GET /staff → 403.
- [ ] **Step 5: Append notes, commit** `feat(api): staff invitations with enforced two-factor sign-in`.

### Task 6 (web-dev): Keycloak login theme

Depends on Task 1.

**Files:** design §9 T6.

**Interfaces:**
- Produces: theme `bookthesport` (login pages of design §5), `npm run keycloak-theme` in `web/` regenerating `keycloak/themes/bookthesport/login/resources/css/tokens.css` and fonts from `web/src/app/tokens.ts`; stable `data-testid="totp-secret"` on the OTP setup manual key.

- [ ] **Step 1: Failing test** `web/src/app/keycloakThemeAssets.test.ts`: committed `tokens.css` equals generator output.
- [ ] **Step 2: Implement** generator, templates, messages cs/en, compose mount, realm `loginTheme`.
- [ ] **Step 3: `npm run verify`** green in `web/`.
- [ ] **Step 4: Runtime** — browser pane or Playwright through jih: sign in, sign up (`prompt=create`), reset password (Mailpit), OTP for test-reception, OTP setup for test-invited-reception; screenshots at 390 and 1280; 8-item checklist vs screen-sign-in with the §5 deviations.
- [ ] **Step 5: Append notes, commit** `feat(keycloak): sign-in pages in the base design`.

### Task 7 (web-dev): auth flow, shells, account

Depends on Task 4 (regenerated client) and Task 6.

**Files:** design §9 T7.

**Interfaces:**
- Consumes: generated `/me` hooks and DTOs.
- Produces: `useMe()`, `useAuthActions(): { signIn(returnTo?: string); signUp(returnTo?: string); signOut() }`, `<RequireSignIn>`, `<RequireProfile>`, `<RequireStaff minRole>`, `CustomerLayout`, `StaffLayout`, routes `PROFILE_ROUTE`, `PROFILE_COMPLETE_ROUTE`, `ADMIN_STAFF_ROUTE`.

- [ ] **Step 1: Failing component tests** — guards never navigate during render; onboarding requires terms; language switch persists (`bts-language` + PATCH); error-code copy; Review Focus 5 in `oidc.test.ts` (`//evil.test`, `https://evil.test` → `/`).
- [ ] **Step 2: Implement**; remove `features/demo`, `ProtectedRoute`, `role.enum`, `useRoles`; depcruise rules.
- [ ] **Step 3: `npm run verify`** green, no "update during render" warning.
- [ ] **Step 4: Runtime** — the agent-browser/Playwright pass of design §9 T7 (profile at jih vs sever, English persists after reload, new sign-up via Mailpit → onboarding → profile, test-claimer sees "claimed").
- [ ] **Step 5: Append notes, commit** `feat(web): sign-in, onboarding and the account profile`.

### Task 10 (mobile-dev): remove the mobile demo

Depends on Task 3 (`openapi.json` without demo). Runs alongside Tasks 4–5.

**Files:** design §9 T10.

- [ ] **Step 1:** remove the demo feature, placeholder role code, their tests and mocks; `npm run generate-api`.
- [ ] **Step 2:** `npm run verify` in `mobile/` green; RN-Web smoke boot (bounded `timeout`).
- [ ] **Step 3: Commit** `refactor(mobile): drop the scaffold demo feature`.

### Task 8 (web-dev): staff screen

Depends on Tasks 5 and 7.

**Files:** design §9 T8.

- [ ] **Step 1: Failing component tests** — table states (active, pending 2FA, deactivated), dialog invite/edit, admin row shows "Vše" with disabled switches, row menu actions.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: `npm run verify`** green.
- [ ] **Step 4: Runtime** — as test-centre-admin with TOTP through real login: list, invite (Mailpit), edit role, refund on, deactivate, reactivate; reception sees ForbiddenView; test-reception at sever sees NotFound; 8-item checklist vs both screen-admin-staff states.
- [ ] **Step 5: Append notes, commit** `feat(web): staff management`.

### Task 9 (quality-engineer): phase-end verification

Depends on all tasks.

- [ ] **Step 1:** fresh stack (compose, migrations, seed, api, web) per `.wiki/dev-environment.md`.
- [ ] **Step 2:** verify AUTH-1, AUTH-2, AUTH-4, AUTH-5, ADM-2, XC-3, XC-15, GDPR-3, NFR-7, §2.2 on the real stack with real identities.
- [ ] **Step 3:** commit `e2e/web/specs/accounts-sign-in.spec.ts`, `e2e/web/specs/staff.spec.ts`, `e2e/web/support/mailpit.ts`; update `platform-foundation.spec.ts` (test-products-admin `/demo` → test-customer `/profile`).
- [ ] **Step 4:** report per ID; regressions go back to the owning task.

## Implementation notes (running)

_Implementers append Design decisions / Deviations / Tradeoffs / Open questions here as they work._

### Design decisions

- ADR drafts 0016–0021 are in the design doc §10; landed by `/wiki-sync` at the end of the card.
- Strict-fidelity deviations approved by team-lead from design §5/§8: Keycloak pages carry no centre branding (Keycloak cannot see the centre host; centre-look owns it); phone and the consent cards live in in-app onboarding, not the Keycloak register page; the "return to your slot" card waits for customer-booking; appearance is remembered on the device; profile sections owned by STU/NOT/GDPR cards are omitted, not stubbed.
- The `DemoItem` model and its drop migration move from Task 2 to Task 3 so every commit builds.
- T1 probe (Keycloak 26.4, live realm built over the admin REST API, then exported and pasted per R2). **`amr` is the 2FA signal; the LoA/`acr` fallback is not used.** Results: browser login staff `amr ["pwd","otp"]`, customer `["pwd"]`; refresh grant keeps `amr`; password grant with `totp` `["pwd","otp"]`; **SSO-cookie re-login keeps `amr` only because the reference configs carry `default.reference.maxAge: 36000`** — with the default max age (0) the first probe returned `amr: []` (and `acr "0"`) on every SSO re-login more than ~1 s after the password login. A customer promoted to `staff` with a live SSO session gets `amr ["pwd"]` on SSO (the api answers 403 TWO_FACTOR_REQUIRED, the web re-asks with `prompt=login`, the next login runs OTP) — the defence-in-depth case of design §4.
- T1: the LoA fallback was built and probed too, and rejected: it only asks for OTP when the client requests `acr` 2 (a client `default.acr.values` per client, which cannot be set on the importable realm for `account-console`), so staff on any other client skip OTP; and a customer's SSO re-login that requests `acr` 2 fails with "invalid username or password" unless a "not staff → Allow access" branch is added. The role-conditional OTP flow enforces OTP on every client of the realm.
- T1 review fix: **`resetCredentialsFlow: "bts reset credentials"`** (choose user → reset e-mail → reset password, all REQUIRED, no "Reset - Conditional OTP"). Probed: reset of test-reception through the Mailpit link shows only `login-update-password`, the OTP credential stays, and the next login asks for the seeded TOTP. Keycloak then logs the user straight into the app; that session's token has `amr: []` (also on SSO re-login), so the api answers 403 TWO_FACTOR_REQUIRED and the web's `prompt=login` runs OTP.
- T1 review fix: **staff without an OTP credential are denied at login, never enrolled there.** Each staff subflow is "user configured → OTP REQUIRED" followed by "Condition - sub-flow executed (not-executed) → Deny access" with message key `btsStaffSetupViaInvitation` (realm `localizationTexts`: "Dokončete nastavení přes odkaz z pozvánky." / "Finish setup from your invitation link."; T6's theme may restyle the error page but must keep the key). "Condition - credential" in 26.4 tests credentials *used* in the current flow, not configured ones, so it does not fit. Probed with a temporary staff user with password only: browser login → 401 error page with the cs/en message, password grant → `invalid_grant`, no CONFIGURE_TOTP is added. Enrolment happens only through the e-mailed action token: for test-invited-reception, execute-actions-email (UPDATE_PASSWORD, CONFIGURE_TOTP) → Mailpit link → `login-config-totp` → `login-update-password` → "Váš účet byl aktualizován" info page. The action token creates **no session**; the first session is an ordinary login with the new password and OTP, `amr ["pwd","otp"]`.
- T1 review fix: `platform_admin` is a composite of `staff`; test-platform-admin holds only `platform_admin` and still gets `staff` in `realm_access` and the OTP prompt (probed: password grant without `totp` → `invalid_grant`).
- T1 review fix: brute force set explicitly — `failureFactor` 10, `waitIncrementSeconds` 60, `maxFailureWaitSeconds` 900, `maxDeltaTimeSeconds` 43200, `minimumQuickLoginWaitSeconds` 60. Mailpit ports bind to 127.0.0.1 (the inbox holds reset and invitation links).
- T1 → T5: an admin `PUT /users/{id}` with a representation read back from the API rewrites `username` to the e-mail (email-as-username realm); after it, login works only with the e-mail. Seeded users keep their short username until such an update.
- T1 → T5: an invite that reuses an **existing but unverified** Keycloak account must also send UPDATE_PASSWORD (not only for a new user): whoever registered the unverified account knows its password, and the e-mail was never proven.
- T1 re-review fix (**fresh sign-in for authenticator changes**). Probed takeover first: after a password reset by e-mail Keycloak logs the user into the app, and in that session `kc_action=CONFIGURE_TOTP` / `kc_action=delete_credential:<id>` went straight to the enrolment / delete page (default `max_auth_age` 300 s). Fix, both in the realm export:
  - `requiredActions` lists all 14 built-in actions with `CONFIGURE_TOTP` and `delete_credential` `config.max_auth_age: "0"`. Probed: 1 s and 2 s after a password + OTP login, both AIAs show the login page and need password **and** the seeded TOTP before the enrolment / delete page. **0 does not close the gap alone:** Keycloak compares in whole seconds, so an AIA in the same second as the login (a script right after the reset auto-login) still got the enrolment page.
  - Therefore `bts reset credentials` also asks staff for their OTP: after reset password, a subflow "user role staff" → "user configured → OTP Form" / "sub-flow not executed → Deny access (`btsStaffSetupViaInvitation`)". Probed: an attacker with the mailbox but not the phone stops at `login-otp` (wrong code stays there, password unchanged, OTP kept); the owner enters the seeded TOTP → `login-update-password` → app session with `amr ["otp"]`; staff without OTP (test-invited-reception) → 401 deny page; a customer's reset is unchanged (`login-update-password`, session `amr []`). So no path yields a password-only staff session any more: browser and password grant require OTP, reset requires OTP, and the execute-actions token creates no session.
  - The realm-level fallback (`CONFIGURE_TOTP` `enabled: false`) was probed and rejected: the AIA is then ignored, but execute-actions-email also skips CONFIGURE_TOTP, so the invitation sets only the password.
  - Invitation still works with the final export: execute-actions-email → Mailpit → `login-config-totp` → `login-update-password` → "Váš účet byl aktualizován"; first login `amr ["pwd","otp"]`.
- T1: the three "staff otp missing" subflows check their sibling by name (`flow_to_check` = "… staff otp configured"). Renaming a "configured" subflow without changing `flow_to_check` silently turns the deny branch on for every staff login (or off). Change them together; QE covers the denial page in Task 9.
- T1 → T9: brute-force quick-login check: two failed attempts within 1 s (e.g. a wrong OTP immediately followed by the right one in a script) lock the user for `minimumQuickLoginWaitSeconds` (60 s) and every code is refused meanwhile. Specs that probe a wrong code should wait over 1 s before the right one, or use a different user.
- T1: `prompt=create` opens `register.ftl` directly (fields email, password, password-confirm, firstName, lastName with email-as-username) — no fallback link needed.
- T1: the service account of `bookthesport-api-admin` (realm-management `view-users`, `query-users`, `manage-users`) can grant and revoke the realm role `staff` (`POST/DELETE /users/{id}/role-mappings/realm` → 204), but `GET /roles/staff` answers **403** (needs `view-realm`). T5 reads the role representation from `GET /users/{id}/role-mappings/realm/available` and filters by name — no extra admin role. The same list contains `platform_admin` (R3 confirmed).
- T1: test users' passwords are imported **pre-hashed** (pbkdf2-sha512, 27 500 iterations, fixed per-user salt): Keycloak enforces `passwordPolicy` (`notUsername`) on plain-text credential values at import, and "password = username" fails it. OTP secrets stay raw (`secretData.value = bts-dev-totp-<username>`). Regenerating a hash: PBKDF2-HMAC-SHA512(password, salt, 27500, 64 bytes), base64.
- T1: reusable OTP is set with the top-level `otpPolicyCodeReusable: true` (Keycloak stores it as attribute `realmReusableOtpCode`); the attribute alone is ignored at import, and the policy fields are only read when `otpPolicyType` is present, so the whole `otpPolicy*` block is in the export.
- T1: `test-products-admin` (realm role `PRODUCTS_ADMIN`, no `staff`, password only) stays until T3 removes the demo and T9 rewrites `platform-foundation.spec.ts` and the mobile demo flow; whoever removes the demo also drops the user and the role from the realm export. `test-user` / `test-tech-admin` and `USER` / `TECH_ADMIN` are gone (nothing logs in with them; the api tests mint their own JWTs).
- T1: the `amr` mapper is on both `bookthesport-web` and `bookthesport-mobile` (design named the web client): a staff token from the mobile client must pass the same api check.
- T2: every new tenant model (`StaffMember`, `CustomerProfile`, `Person`, `ConsentRecord`) also carries a plain `centre Centre` relation besides the composite profile relation, because the invariants spec requires an FK `(centre_id) → centre(id)` on every tenant table; `Centre` gains the back-relations.
- T2: `app_sync_user_account` is a `LANGUAGE sql` function using `$1…$4` (the named parameters `email`/`first`/`last` would otherwise be ambiguous with column names) and stores `lower(btrim(email))`, so the e-mail CHECK can never trip through the sync path even if a caller forgets to normalise (Review Focus 3 defence in depth). The CHECK still guards every other writer.
- T2: `customer_number_seq` is created in a short hand-SQL prelude **above** the generated SQL, because the generated `CREATE TABLE customer_profile` already carries the `dbgenerated` default `(nextval('customer_number_seq'::regclass))::text`. Drift check (`prisma migrate dev --create-only`) after applying: empty migration — the default, the standalone sequence, the partial index and the CHECKs cause no drift.
- T2: the seed creates a UserAccount for all seven realm test users (incl. test-claimer and test-platform-admin, which have no profile or staff row) and upserts accounts by `keycloakSubject`, using the returned id for staff and profiles, so an account first created by a real `GET /me` sync is reused. Account names copy the T1 realm export (`Test Customer`, …, `Klára Dvořáková`); profile/person names follow design §7 ("Jana Nováková", "Jana Novakova", "Petr Novák", "Klára Dvořáková"). Staff rows and the claim fixture are reset to the fixture on every run (`deactivatedAt` null, test-claimer desk profile unlinked); the append-only consent log is seeded once per profile, never rewritten. Fixed profile ids `c2000000-0000-4000-8000-000000000{101,102,201,202}`.
- T2: `TEST_IDENTITIES` is exported from `api/prisma/seed/identities.seed.ts`; the `TestUsername`/`TestIdentity` types stay module-private until T3 needs them (knip flags unused exported types).
- T3: `AccessGuard` looks up the active `StaffMember` (one `TenantDb.run`) on **every** `Access.*` route with a resolved centre, `signedIn` included, so `ActorContextStore.get().staff` is ready for `GET /me` (T4) without a second read. `@Public()` routes skip the guard entirely. `ActorContextStore.get()` throws when called outside an `Access.*` route instead of returning `undefined`.
- T3: the "not active staff here" 404 is built word for word like Nest's unknown-route 404 (`Cannot <METHOD> <originalUrl>`, code `NOT_FOUND`); the access spec compares both bodies (XC-3).
- T3: `platformAdmin` in the actor context = realm role `platform_admin` **and** `otp` in `amr`; without OTP it is false.
- T3: `StaffRoleEnum` members follow the house enum rule (`RECEPTION = 'reception'`, `CENTRE_ADMIN = 'centre_admin'`); design §3's `StaffRoleEnum.reception` spelling reads `StaffRoleEnum.RECEPTION`. T4/T5 expose it in DTOs with `enumName: 'StaffRole'`.
- T3: test `getAuthHeader(identity, { twoFactor?, emailVerified? })` defaults `twoFactor` to true for realm role `staff` (Keycloak enforces the OTP form) and false otherwise, `emailVerified` to true; realm roles per user mirror design §4. `TestUsername` is now exported from the seed. `expectStaffProtected` covers 401/401, 404 customer + platform admin, 403 TWO_FACTOR_REQUIRED, 403 FORBIDDEN (reception on a centre_admin route); the foreign-centre 404 is asserted in the spec with a sever url.
- T3: removing the demo left the scaffold helpers `src/common/dto/{auditing,paginator}.dto.ts` and `src/utils/{controller,paginator,type}.utils.ts` without a user, and knip fails on unused files (doctrine pt 5), so they are deleted. **T5 restores `paginator.dto.ts`, `paginator.utils.ts` and `controller.utils.ts` (`prepareTag`) for `GET /staff` verbatim from the backend reference implementation (or `git show 97c2aff:api/src/...`); `type.utils.ts`/`auditing.dto.ts` come back with the first mapper that needs them.**
- T6: the theme `keycloak/themes/bookthesport/login` (parent `base`) overrides `template.ftl` plus login, register, login-otp, login-config-totp, login-reset-password, login-update-password, login-verify-email, info and error; a shared `bts-fields.ftl` macro renders every labelled input. `theme.properties` maps the `kc*Class` properties to the theme's classes, so base pages it does not override (logout confirm, page expired, select authenticator …) still render in the same frame. One responsive markup: below 600 px (MUI `sm`) the phone composition (back button app bar, `.bts-card` is `display: contents`, actions pushed to the bottom), from 600 px the desktop one (paper top bar with the wordmark, 440 px card centred, trailing caption under the card).
- T6: `web/scripts/keycloak-theme-assets.ts` (`npm run keycloak-theme`, Node 24 type stripping) writes `resources/css/tokens.css` from **all** of `tokens` + `mockupTokens` (`--bts-*` custom properties, light in `:root`, dark under `prefers-color-scheme: dark`) and copies Manrope latin + latin-ext woff2 from `@fontsource-variable/manrope` (unicode ranges read from its `wght.css`); `keycloakThemeAssets.test.ts` fails when the committed CSS or fonts differ. The script and that test compile under `tsconfig.node.json` (node + vitest types, `allowImportingTsExtensions`; the test is excluded from `tsconfig.app.json`), so the app program never sees node types; `@types/node@^24` is now a direct devDependency.
- T6: `bts.css` has no hex value; colours, type, radii, heights, ring widths and motion are token variables. The px literals left are the mockup's layout-only geometry (`cd-body` 28/24/36 padding, `cd-auth` 440 px width / 28 px padding, 56 px large logo, 46 px icon inset, 6 px label gap, 22 px button padding).
- T6: the OTP setup page always shows the QR code **and** the manual key (`<code data-testid="totp-secret">`, base32 as Keycloak formats it, with spaces) plus algorithm/digits/period — no separate manual mode needed for e2e (R7). Logout-other-sessions checkboxes are omitted on update-password and OTP setup (first-time setup in the login flow; nothing to log out).
- T6: Keycloak copy is overridden in `messages_{cs,en}.properties` for every string the pages show (incl. the field validation messages, `requiredActionsMessage`, `requiredAction.*`, `error-user-attribute-required`); the realm's `btsStaffSetupViaInvitation` text (25c6918) renders through the same alert/error frame. Required-action warnings are hidden (`hideWarnings`) on the update-password, verify-e-mail and OTP-setup pages, whose caption already says what to do.
- Web demo removal (moved forward from T7 because T3 removed `/demo/items`, commit `refactor(web): drop the scaffold demo feature`): `features/demo`, `test/mocks/demo.mock.ts`, `DEMO_ROUTE`, the demo i18n keys and the now unused deps `react-hook-form` / `@hookform/resolvers` are gone (T7 re-adds the form deps). The index redirects (query and hash kept) to `HOME_ROUTE` `/home`, a `ProtectedRoute roles={[]}` landing inside `AppLayout` (centre name, nav item "Úvod"/"Home"); `ProtectedRoute`, `role.enum`, `useRoles` stay for T7 because the test harness still uses them.
- T4: `UserAccountService.sync(tx, token)` (`src/identity/`) refuses a token whose e-mail is empty after `trim().toLowerCase()` (403 EMAIL_NOT_VERIFIED, "The sign-in carries no e-mail.") and maps the function's 23505 — reported by the driver adapter as `P2010` with `driverAdapterError.cause.originalCode = '23505'` — to 409 ACCOUNT_CONFLICT. `normalizeEmail` lives beside it and is the one normaliser of the api.
- T4: claims (`GET /me` `claimableProfile`, `POST /me/profile`) match only the **verified token e-mail** (`email_verified === true`, non-empty) against `customer_profile.email_normalized` of an unclaimed profile; the account mirror is never read for it. The claim is `updateMany({ id, userAccountId: null })` and must hit exactly one row, so a concurrent claim of the same desk profile ends in 409 PROFILE_EXISTS. A `P2002` on creating the own profile (a concurrent onboarding winning `(centre_id, user_account_id)`) also answers 409 PROFILE_EXISTS (Review Focus 2). A profile with the e-mail claimed by another account answers 409 ACCOUNT_CONFLICT before the insert.
- T4: `GET /me` writes the linked profile's `emailNormalized` only from a verified token e-mail (a clash with another profile is logged `PROFILE_EMAIL_CONFLICT` and skipped); staff sign-in: `activatedAt = coalesce(activatedAt, now())` whenever `amr` has `otp`, `lastSignInAt = auth_time` only when the token carries `auth_time` (password grants do not — the runtime check shows `lastSignInAt` unchanged for a password grant).
- T4: `MeDto.staff.canRefund`/`canExport` are the **effective** grants (true for a centre admin), like `StaffMemberDto`. Sign-up consents: terms + privacy always, marketing only when given (`termsVersion = CentreSite.termsVersion`); claimed desk names are kept, the chosen language is applied, a missing phone is filled. Walk-ins get the centre's default language and no consent records; `updatedBy` is the acting staff member's UserAccount id.
- T4: shared helpers added with their first user: `@User()` (`src/auth/authentication/user.decorator.ts`), `@NotRequired()` and `@IsStringOrNull()` (`src/common/validation/`, reference §9 verbatim), and `getAuthHeader(..., { email })` in `test/utils/auth.utils.ts` (additive option for mixed-case and empty e-mail tokens). `CustomerNameReqDto` (`src/customer/customer.dto.ts`) is the shared name base of `CreateMyProfileDto` and `CreateWalkInDto`.
- T5: `POST /staff` and `POST /staff/{id}/invitation` carry `@ManualTenantTransaction()` (`src/tenancy/manual-tenant-transaction.decorator.ts`, honoured by `TenantTransactionInterceptor`): the guards still run (the access guard's own `TenantDb.run`), the handler runs each step as its own `TenantDb.run`. The spec proves it with a probe: the MSW Keycloak fake records `TransactionHost.isTransactionActive()` during every admin call — all `false` on the staff routes, and a spec-local control route that calls Keycloak inside an ordinary request transaction records `true`, so the probe is not vacuous.
- T5 (review fix): the setup e-mail's actions are derived from Keycloak, not from "new user". An account whose e-mail is **unverified** has every credential distrusted: its `password` and `otp` credentials are deleted through the admin API (`getCredentials`, `deleteCredential`) and the mail carries `UPDATE_PASSWORD`, `CONFIGURE_TOTP`, `VERIFY_EMAIL` (whoever registered the unverified address may have set them). A verified account gets `UPDATE_PASSWORD` without a password and `CONFIGURE_TOTP` without OTP (test-invited-reception has neither). The resend recomputes the same way. A verified account with password and OTP still gets the invitation mail, with an empty action list (Keycloak 26.4 accepts `[]` and sends it, probed; its copy reads "…akcí u účtu …: ." until branded e-mails land), so `invitationSentAt` does not tell the admin that the address belongs to a fully set-up account.
- T5 (review fix, supersedes the request-origin link): the setup e-mail returns to the **resolved centre's** public web origin `<PUBLIC_WEB_SCHEME>://<centre web host>[:<PUBLIC_WEB_PORT>]/`. `ResolvedCentre.webHost` is set by `CentreResolver` from validated parts only — `<slug>.<matched base domain>` or the centre's custom domain — never the raw Host / X-Forwarded-Host (their ports and X-Forwarded-Proto are ignored; spec `staff-invitation-origin.e2e-spec.ts` with TRUST_PROXY=1). Dev: `PUBLIC_WEB_SCHEME=http`, `PUBLIC_WEB_PORT=5173`, so `Host: jih.localhost` links to `http://jih.localhost:5173/`. **Limitation:** in the dev/test `/c/<slug>` path-prefix mode the host is `<slug>.<first CENTRE_BASE_DOMAINS entry>`. Keycloak still checks the link against `bookthesport-web`'s redirect URIs; the MSW fake does too (400 otherwise → 201 with `invitationSentAt: null`, resend 503). `.env.test` sets `PUBLIC_WEB_PORT=8443` explicitly, because `ConfigModule` also reads a local `api/.env`.
- T5: `PATCH /staff/{id}` locks the acting admin, the target and **every active centre admin** of the centre (`SELECT … FOR UPDATE … ORDER BY id`, RLS-scoped) in the request transaction before deciding: two admins demoting each other serialise and the second sees the first's change, so the zero-admin race of R5 is prevented, not only accepted. Order of checks: acting admin no longer active → 404, demoted meanwhile → 403 FORBIDDEN; then LAST_CENTRE_ADMIN (the target is the only active admin and the change demotes or deactivates it — so the sole admin demoting themselves answers LAST_CENTRE_ADMIN); then OWN_ACCESS_CHANGE (own role change or self-deactivation; own permission switches and a same-role PATCH are allowed).
- T5 (review, **GDPR choice**): a staff member's names are shown only once they have signed in with 2FA at this centre (`activatedAt` set). Before that the invitation answer carries the names the admin typed, and the list / PATCH answers carry `null` — never the name an existing account registered in Keycloak, so inviting an e-mail does not reveal who holds it. The admin-typed names are written into the mirror only for a Keycloak user this invitation created; an existing account's UserAccount is never written with them (a missing mirror row is created with the e-mail only, names null, and `GET /me` syncs the real names). Persisting the typed names for the list would need a StaffMember column (schema change, not done).
- T5 review (real PostgreSQL, MEDIUM 5): test-reception-refund was promoted to centre_admin through the api, then test-centre-admin and test-reception-refund demoted each other with two parallel `PATCH { role: reception }` (TOTP tokens, bounded api on :8096), three rounds: each round exactly one 200 and one 403 FORBIDDEN, and `SELECT count(*) … role='centre_admin' AND deactivated_at IS NULL` = 1 afterwards (restored by `npm run seed`). The responses do not show whether the loser waited on the row lock or was stopped earlier by the guard's own read (both answer "Your role does not allow this."); the invariant held either way. PGlite serialises connections, so the e2e suite cannot reproduce the race: no automated test of the lock itself (test debt).
- T5: invite step 1 checks an active member by the **mirrored** e-mail only as a fast path (no Keycloak call for an obvious duplicate); the authoritative check is by Keycloak subject inside step 3, and a concurrent invite losing the `(centre_id, user_account_id)` unique (P2002) also answers 409 STAFF_EXISTS. A Keycloak 409 on create (user created concurrently) re-reads the user. A disabled Keycloak account answers 409 `STAFF_ACCOUNT_DISABLED` (new ErrorCode; T7/T8 add the cs + en copy), on invite and on resend. A reactivated member gets the new role and permissions and `invitationSentAt: null` until the new mail goes out; `activatedAt` is kept. `updatedBy` is the acting admin's UserAccount id (looked up by token subject).
- T5: `POST /staff/{id}/invitation` for a deactivated member answers 404 (`findUniqueOrThrow` with `deactivatedAt: null`); reactivation goes through `PATCH { deactivated: false }` or `POST /staff`. Per-member cooldown of 60 s (review fix): the send slot is claimed with a conditional `updateMany` on `invitationSentAt` before Keycloak is called (a second resend within a minute → 429 RATE_LIMITED, concurrent resends cannot both mail) and released again when Keycloak fails (503 IDENTITY_UNAVAILABLE, `invitationSentAt` as it was).
- T5: the Keycloak admin client is blueprint c over `HttpService` (`@nestjs/axios` pinned to exactly 4.0.1 — 12.x conflicts with `@nestjs/terminus`'s peer range — and `axios` pinned to exactly 1.20.0, since 1.21.0 was two days old), `proxy: false` on both the token and the admin requests (an environment HTTP(S)_PROXY never sees the secret or the token). A 401 drops the cached token and retries the call once; every other failure maps to 503 IDENTITY_UNAVAILABLE with the generic "Service unavailable." (ADR-0014); the log records operation + status only; `getUser` maps a Keycloak 404 to NotFoundException. Config: `HTTP_TIMEOUT` (5000 ms), `HTTP_MAX_REDIRECTS` (0), the `KEYCLOAK_*` / `INVITATION_LIFESPAN_HOURS` keys and `PUBLIC_WEB_SCHEME` / `PUBLIC_WEB_PORT`; Joi refuses the realm export's dev secret for `KEYCLOAK_ADMIN_CLIENT_SECRET` when `ENV` is stage or production.
- T5: `GET /staff` orders by e-mail, then id (not by name: hidden names must not order the list either); `StaffQueryDto` re-declares `pageSize` (default 50, `@Min(1)` so a zero page size cannot divide by zero). `paginator.dto.ts` and `paginator.utils.ts` are restored from the reference; `controller.utils.ts` is **not**: the staff controller uses `@ApiTags(STAFF_TAG)` like `CentreContextController` (design §6 tag constant `staff`), so `prepareTag` would be an unused file for knip. `PATCH`'s lock query names `centre_id` explicitly besides RLS.

### Deviations

- T1: Keycloak user representations show `username` = e-mail (`registrationEmailAsUsername`), while tokens keep `preferred_username` = the import username (`test-reception`); login by `test-reception` and by `test-reception@example.com` both work. T5 must match users by `email` (`exact=true`), never by `username`.
- T1: password-grant tokens carry no `auth_time` (browser tokens do). T4's `lastSignInAt = auth_time` must tolerate its absence (curl/e2e password grants).
- T2 (ERD): `CustomerProfile.emailNormalized` is a plain `@@unique([centreId, emailNormalized])` (design §7) until `mergedIntoId`/`anonymisedAt` land; the CUS-4/GDPR card converts it to the approved partial unique `WHERE merged_into_id IS NULL AND anonymised_at IS NULL`. `docs/erd.md` keeps "partial" as the target (review of 97c2aff).

- T3 (runtime): with no `Access.*` route in the app until T4, the running-api evidence is `/health` 200, `/centre-context` 200, `/demo/items` 404 and `/me` 404 (route lands in T4, not 401 yet); the guard matrix is proven by `test/auth/access.e2e-spec.ts` only.
- T2/T3 review: `app_sync_user_account` is owned by the NOLOGIN role `bts_identity_writer` (no superuser, no BYPASSRLS; only SELECT/INSERT/UPDATE on `identity_user_account`, no CREATE on `public`). Like `bts_app`/`bts_platform` it is **provisioned outside migrations** (`docker/postgres/init/01-roles.sql`, `api/test/pglite-db.ts`); a non-superuser migration role must also be granted membership by provisioning (`GRANT bts_identity_writer TO <migration role>` — only a role with ADMIN on it can). Migration `20261029184852_identity_writer_provisioned` RAISEs when the role or that membership is missing and re-asserts grants and ownership (temporary `CREATE` on `public` for the `OWNER TO`, revoked right after). No migration creates the role (`20261029184119` no longer does, see Deviations); the dev DB was re-created from `01-roles.sql`. The function pins `search_path = pg_catalog, public, pg_temp` and `TimeZone = UTC`; CHECKs `identity_user_account_email_shape` and `customer_profile_email_normalized_not_empty`.
- T3: `keycloak/realm-export.json` still carries `test-products-admin` and the realm role `PRODUCTS_ADMIN` (T1 note): T3's dispatch forbids touching `keycloak/`, so dropping them is left to T9 (with `platform-foundation.spec.ts`) or a T1 follow-up.
- T10: the mobile demo removal left more scaffold pieces without a user, and knip fails on them (doctrine pt 5), so they went too: `ForbiddenView` (+ `common.error.forbidden`), `offline/PendingSyncBadge.tsx`, `useIsOnline` (`offline/network.ts`), the `setOnline` fake, and the deps `jwt-decode`, `react-hook-form`, `@hookform/resolvers`, `date-fns` (+ the demo-only i18n keys). The outbox itself stays; `outbox.test.ts` now registers a test-only kind over the shared `http` instead of the demo one. `renderWithProviders`/`mockAuth` take raw realm-role strings (no `Role` enum until P7 brings real mobile roles). The signed-in index is a placeholder `features/home/HomeView` ("You are signed in.") instead of the `/demo` redirect. `e2e/mobile/flows/demo-create-item.yaml` only tested the demo and is deleted (`flows/.gitkeep` keeps the `npm run e2e` path). **P7 restores the badge, `useIsOnline`, `ForbiddenView`, role parsing and the form deps from the mobile reference implementation (or `git show 6a819b0:mobile/...`).**
- T10 (runtime): the realm's `bookthesport-mobile` client admits redirects to `http://localhost:8081/*` only, so the bounded smoke on :8095 proves boot only (redirect to `/login`, no console errors); Keycloak rejects the :8095 redirect URI (400). The signed-in pass ran on a second bounded instance on :8081.

- T3 review: `20261029184119_harden_identity_sync` did not apply under a non-superuser migration role (42501 on its `GRANT bts_identity_writer TO current_user`; its `OWNER TO` needed CREATE on `public`). Decision (team-lead, nothing deployed, unpushed): the migration file is edited in place to drop its role-creation/membership block and its `OWNER TO`; ownership is set only by `20261029184852`. The dev DB was re-created (`docker compose down -v && up -d`, migrations, seed); a throwaway database owned by a non-superuser migrator (member of `bts_identity_writer`) applies all 7 migrations with plain `prisma migrate deploy`.
- T3 review: `AuthenticatedUser.email` is `''` when a token has no string `email`; **T4 refuses to sync the account or claim a profile on an empty e-mail** (`emailVerified` is `email_verified === true`).
- T3 review: `getRouteAccess` (`src/auth/route-access.ts`) is the one precedence rule for `JwtAuthGuard`, `AccessGuard` and the inventory spec: the handler's own `@Public()` or `Access.*` overrides the class's, whichever key; at one level `Access.*` beats `@Public()`. `Access.signedIn` without a resolved centre runs only on a route explicitly scoped `optional`/`none` (otherwise 404 CENTRE_NOT_FOUND, fail closed); `Access.staff` on a non-`required` scope is a developer error the inventory spec fails on (and the guard answers 404 CENTRE_NOT_FOUND when no centre resolves). The inventory walks the prototype chain, so inherited handlers count.
- T6 (strict, approved §5): no centre name, logo or colour on the Keycloak pages — the large logo tile shows "BTS" on the base accent, the caption under the title and the desktop top bar show "BookTheSport"; the desktop top bar has no centre navigation and no "Přihlásit se" button (the app's nav belongs to the centre, which Keycloak cannot see). Register has first + last name in one row, e-mail and one password field with "Alespoň 8 znaků"; phone and consent cards move to onboarding (T7); the "return to your slot" card is absent.
- T6: register keeps a single password field as drawn; a hidden `password-confirm` is filled from it on submit because Keycloak's registration still validates the confirmation. Without JavaScript registration fails with "Hesla se neshodují" (Keycloak pages need JS anyway).
- T6: pages without a canonical visual (OTP, OTP setup, reset, new password, verify e-mail, info, error) follow the sign-in composition (centred logo, title, caption; fields; bottom action stack). The error alert uses `color-mix` of `--bts-danger` into the surface (7 % light, 18 % dark — the design-language tint rule) because `tokens.ts` has no `dangerTint` (mockup `--danger-tint`); T7 may add `dangerTint` to `mockupTokens` and the generator picks it up.
- T6: no language switcher on the Keycloak pages (none in the mockup); the language follows `ui_locales` (and Keycloak's locale cookie). Dark mode follows `prefers-color-scheme` only — the in-app appearance choice cannot reach Keycloak.
- T6: Keycloak's `authChecker.js` / `passwordVisibility.js` are not loaded (they live in `keycloak.v2`, not `base`): no cross-tab "already signed in" polling and no show-password toggle (neither is in the mockup).
- T4: request DTO names follow design §6 (`CreateMyProfileDto`, `UpdateMyProfileDto`, `CreateWalkInDto`) rather than the `…ReqDto` suffix, because they are the OpenAPI schema names the web consumes; only the new `MarketingConsentReqDto` uses the suffix.
- T5: the outbound-OAuth `AuthService` (`src/auth/auth.service.ts`, `TokenDto` in `src/auth/auth.dto.ts`) fetches the token lazily and refreshes it when within 60 s of expiry (concurrent callers share one fetch) instead of the reference's fetch-on-module-init + `setTimeout` loop: no timer outlives `app.close()` in the e2e suites or `openapi:dump`, and the api boots while Keycloak is down. `provider` is an abstract readonly field (lint `class-literal-property-style`).
- T5: `@Param('staffMemberId', ParseUUIDPipe)` instead of the house "no pipe for UUIDs": a malformed id would reach the `::uuid` cast / uuid column and answer 500; it now answers 400 "Validation failed (uuid is expected)".
- T5 (review fix, **reference deviation → ADR via /wiki-sync**): `GetPaginatedDto` names its envelope class per resource (`StaffMemberDto` → `StaffMemberPage`) instead of the reference's shared `GetManyAndCount`, which Swagger keys by class name — the second paginated list would have silently replaced the first schema in `openapi.json`.

- T4 review: `app_sync_user_account` (migration `20261029192047_identity_sync_no_op_writes`) updates the row only when e-mail or name differ (`IS DISTINCT FROM`), with a fallback `SELECT id`, so the `GET /me` on every page load writes nothing for an unchanged identity. `lastSignInAt` only moves forward. A sign-up that declines marketing over a granted (desk or imported) consent appends `marketing / granted false / sign_up`. A `P2002` during onboarding answers ACCOUNT_CONFLICT for the e-mail unique, PROFILE_EXISTS otherwise (walk-in: EMAIL_TAKEN for the e-mail unique), read from the adapter's constraint fields (`src/common/exceptions/unique-violation.ts`).

### Tradeoffs

- T3 review (accepted residual, ADR-0016): the guard reads the membership in its own `TenantDb.run` before the request transaction opens, so a deactivation committed between the two lets that one in-flight request through; the next request gets 404.
- T3 review: **T5 must re-read the acting admin's and the target's membership inside its own transaction with a row lock** (`SELECT … FOR UPDATE` on the `identity_staff_member` rows) before deciding LAST_CENTRE_ADMIN / OWN_ACCESS_CHANGE; the guard's `ActorContext.staff` is a snapshot.

- T2: none of the new models goes into `SOFT_DELETE_MODELS` (ERD Choice 7: UserAccount hard-deleted, StaffMember deactivated, profiles anonymised, consents append-only).

### Open questions

- For `/wiki-sync` (dev-environment.md / hosting runbook): **stage/production provisioning of `bts_identity_writer`**, before the first `prisma migrate deploy`, by a role with ADMIN on it (the cluster admin): `CREATE ROLE bts_identity_writer NOLOGIN NOSUPERUSER NOBYPASSRLS;` then `GRANT bts_identity_writer TO <migration role>;` (only a role with ADMIN can grant it; the migration RAISEs without either). Like `bts_app`/`bts_platform`, never created by a migration.

- For `/wiki-sync` (dev-environment.md): the dev roles now include `bts_identity_writer` (NOLOGIN, owner of `app_sync_user_account`; created by `01-roles.sql` on a new volume, by hand — `CREATE ROLE bts_identity_writer NOLOGIN;` — on an older one). It owns a function, so dropping or renaming it needs `REASSIGN OWNED BY bts_identity_writer TO <owner>` (or a new owner via a migration) first; a non-superuser migration role must be a member of it.

- T2 review: **`customer_number_seq` can collide with imported numbers.** Customer numbers are unique per centre, and an imported numeric number ≥ 100001 can meet a later `nextval` at the same centre (unique violation, aborting the request). The import card decides: a native prefix or range (e.g. own numbers from a high range), a separate source-number column kept beside ours, or bumping the sequence past the highest imported number per centre (global sequence, so the max over all centres).
- T2 review: **Stale e-mail mirror lockout.** User A changes the Keycloak e-mail x → y but has not called `GET /me` since; user B registers with x → `app_sync_user_account` raises 23505 → 409 ACCOUNT_CONFLICT until A syncs. Proposed resolution (T4, and platform-administration for the cross-centre view): on ACCOUNT_CONFLICT, outside the request transaction, read the current holder from Keycloak by subject and re-sync it, then retry once.
- T2 review: **StaffMember → UserAccount is `Restrict`, but GDPR-4 hard-deletes UserAccount** ("delete everywhere"). The GDPR card must decide: deactivate and detach memberships first (an anonymised placeholder account?), or SetNull on a nullable `userAccountId` for deactivated members.
- T1: **`bookthesport-api-admin`'s `manage-users` is platform-admin-equivalent** — the secret can grant `platform_admin` (R3) or reset any user's credentials. Production blocker: scope the service account with Keycloak fine-grained admin permissions v2 to mapping only the role `staff` and managing users, and keep the secret in the secret store. Owner: hosting / platform-administration.
- T1: **Production realm checklist** (with design Q4): `otpPolicyCodeReusable` false, `directAccessGrantsEnabled` false on the web and mobile clients, `sslRequired` `external`, the `bts direct grant` binding unused, no `admin-cli` password grants for the realm, real SMTP, per-host redirect URIs, generated client secret.
- T1: the amr reference `default.reference.maxAge` (36000 s) must stay ≥ `ssoSessionMaxLifespan` (Keycloak default 36000 s): if the SSO session outlives the max age, SSO re-logins lose `otp` and staff get TWO_FACTOR_REQUIRED mid-session. Change both together.
- T1: a staff member who loses the authenticator cannot recover by e-mail any more (reset no longer touches OTP), so design Q2 (admin-triggered OTP reset through the admin API) is needed before the first live centre. Owner: centre-administration or platform-administration.
- T6: the realm currently has no staff user with a password but no OTP, so the `btsStaffSetupViaInvitation` denial was not seen rendered at runtime; it uses the generic alert/error frame. QE (T9) should cover it when an invite flow leaves such a user.
- T5: jscpd reports `InviteStaffDto`'s first/last name block as a clone of `CustomerNameReqDto` (below the threshold). `customer-staff-isolated` forbids sharing it across the modules; a `PersonNameReqDto` in `src/common/dto/` would remove it (a refactor of T4's DTO, left for review).
- T5: the stale-mirror ACCOUNT_CONFLICT (T2 review) also hits invitations: a Keycloak user deleted and re-created with the same e-mail gets a new subject, and step 3's sync answers 409 ACCOUNT_CONFLICT after Keycloak already holds the new user with role `staff` (harmless: the role only adds the OTP prompt). Same resolution as T2's proposal.

- T5 review: the invitation mail to a fully set-up account has an empty action list, and Keycloak's default e-mail copy then reads "…provedení následujících akcí u účtu …: .". Branded invitation e-mails (NFR-7, later card) should word it as "you were added to <centre>".