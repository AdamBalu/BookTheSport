# Design: `accounts-sign-in` (R1, P1)

I read the card, spec §2 / §3 / §4.2 / §4.15–4.17, `docs/erd.md`, ADR-0001..0015, patterns, open questions, dev-environment, the platform-foundation plan notes, the current `api/` auth, tenancy and test code, the `web/` auth, router and boot code, the realm export, compose, `e2e/` and the three mockup screens. I probed the running Keycloak read-only: it is 26.4.7, ships `oidc-amr-mapper`, `conditional-user-role` and `auth-otp-form`, offers only the built-in themes, has `realmReusableOtpCode=false`, and its default flows use "Condition – user configured". Effective fidelity: **strict**.

## 1. Scope

**In:**
- The real role model and authz core (replaces the placeholder roles, `RolesGuard` and the `demo` module).
- Identity sync with Keycloak, the customer profile per centre, and onboarding with the GDPR-3 consents.
- `GET /me`, the profile api and screen, and the language choice persisted (closes that open question).
- The `POST /customers/walk-in` api.
- Staff management api and screen (all of **ADM-2**) with enforced 2FA.
- The Keycloak login theme in the base design; registration, e-mail verification and password reset (AUTH-1).
- Minimal customer and staff shells.
- The dev stack changes: realm, Mailpit, TOTP test users.

**Out, and who owns it:**
- Walk-in **UI** ("Nový zákazník" in pickers and search): `customers` / `reception-calendar`.
- Phone-match claim confirmation = merging the desk profile into the account profile (CUS-4 merge): `customers`.
- Profile-screen sections Student (STU), Upozornění reminder toggles (NOT), and data download / delete (GDPR): their own cards. They are omitted, not shown as placeholders.
- Centre branding on the Keycloak pages: `centre-look`.
- Platform-admin UI and the first-admin endpoint: `platform-administration` (PLT-1), reusing `StaffService.invite`.
- Audit entries for staff changes: `centre-administration` (ADM-5).

**Card updates for `/wiki-sync`:** `centre-administration` drops ADM-2 and `screen-admin-staff`. This card adds ADM-2. Its seed line "phone claims it and keeps 2 bookings" is corrected per ADR-0008: a phone match only shows a hint, and the bookings part moves to the `customer-booking` seed.

**Mobile:** removing the api `demo` module breaks `mobile/`, because its `generate-api` drops `/demo/items` and the mobile demo feature uses the placeholder `Role`. A small mechanical **mobile-dev** task is needed (T10). The alternative is keeping the api demo until P7, which I do not recommend.

## 2. Identity model

- **Keycloak** holds the login: e-mail as username, password, first and last name, OTP, and the realm roles `staff` (anyone who must use 2FA) and `platform_admin`.
- **`UserAccount`** (platform-level, `identity_user_account`) mirrors `sub`, e-mail and first/last name. It is synced on every `GET /me`, and created at staff invite. `bts_app` keeps **read-only** on platform tables. Writes go through the SECURITY DEFINER function `app_sync_user_account(subject, email, first, last) → uuid` (ADR draft C).
- **No lazy profile creation.** The first authenticated visit at a centre gets `GET /me` → `profile: null`, and the web shows onboarding at `/profile/complete`:
  - Fields: first/last name prefilled from the token, phone, language.
  - Required: the terms + privacy checkbox. Optional: marketing (GDPR-3).
  - `POST /me/profile` creates the `CustomerProfile`, the `self` `Person` and 2–3 `ConsentRecord`s (`source=sign_up`, `termsVersion = CentreSite.termsVersion`).
  - This one step covers both a brand-new sign-up and an existing login at a second centre (AUTH-1).
- **Which centre** is always the request host (ADR-0009). Keycloak never needs to know it.
- **Claim (ADR-0008):** inside `POST /me/profile`:
  - When the token says `email_verified=true` and there is an unclaimed profile at this centre with `emailNormalized = normalize(token.email)`, that profile is **linked** (`userAccountId` set). New consents are appended, a missing phone is filled, and the desk names are kept. The response says `claimed: true`. `GET /me` exposes `claimableProfile: true` beforehand, so the form can say "we found your profile from the desk".
  - When there is no e-mail match but an unclaimed profile has the same `phoneE164`, a new profile is created and the response carries `deskProfileHint: true`. The web shows "Ask reception to link your desk profile". Reception confirms through the CUS-4 merge. **No auto-claim by phone.**
- `email_verified=false`: `POST /me/profile` answers 403 `EMAIL_NOT_VERIFIED`. Keycloak's `verifyEmail` normally blocks this before it can happen.
- **Binding invariant (T3–T5, review of T2):** nothing authorises or claims by `identity_user_account.email`. Authorisation keys on the token `sub` (`keycloakSubject`); a claim matches the *verified token* e-mail against `CustomerProfile.emailNormalized`. The mirrored e-mail can be stale and is display data only.

## 3. Staff authorisation (ADR-0003)

**Global guard order:** `CentreGuard → CentreThrottlerGuard → JwtAuthGuard → AccessGuard`. `AccessGuard` replaces `RolesGuard`.

**Decorators** (`api/src/auth/authorization/access.decorator.ts`, class level with per-method override):

```ts
Access.signedIn()                                   // any valid token at the resolved centre (customer, staff, platform admin)
Access.staff(StaffRoleEnum.reception | centre_admin) // minimum role; centre_admin ⊇ reception
// later cards add Access.staffPermission('refund'|'export') (centre_admin OR canX) and Access.platformAdmin()
```

- **Deny by default.** A handler with neither `@Public()` nor `Access.*` gets 403 FORBIDDEN, and an e2e route-inventory spec fails the build on such a route. Do not define `Access.staffPermission` or `Access.platformAdmin` yet: knip would flag them as unused exports.
- **Staff check:**
  - `StaffAccessReader.findActive(tx, subject)` (in `src/auth/`, core) runs inside `TenantDb.run(centre.id, …)`. Guards run before the tenant interceptor, so nesting cannot happen.
  - The query: `staffMember.findFirst({ where: { deactivatedAt: null, userAccount: { keycloakSubject } } })`.
  - Result → response:
    - No active row at this centre → **404 NOT_FOUND** (XC-3: a foreign-centre or non-staff caller sees the route as nonexistent).
    - Row found but the token's `amr` lacks `otp` → **403 TWO_FACTOR_REQUIRED**.
    - Role rank too low → **403 FORBIDDEN**.
  - The result goes to a new CLS `ActorContextStore` as `{ subject, email, emailVerified, twoFactor, platformAdmin, staff? }`. A deactivated row counts as no row: revocation is instant.
- **Platform admin:** realm role `platform_admin` plus `amr` containing `otp`. It has no StaffMember, so staff routes answer 404 for it (XC-20).
- **First centre admin:** in dev it comes from the seed. PLT-1 (platform-administration) will call `StaffService.invite(centreId, …)` from the platform module. No CLI now.
- **Code removed:** `Role` enum, `roles.decorator`, `roles.guard`, `src/demo/`, `test/demo/`. `AuthenticatedUser` gains `emailVerified`, `amr: string[]`, `authTime`.

## 4. Staff 2FA (AUTH-4 / XC-15)

- **Keycloak enforces it.**
  - Two custom flows: `bts browser` and `bts direct grant`. Each is a copy of the default flow with the conditional 2FA subflow condition replaced by **Condition – user role = `staff`** → OTP Form **REQUIRED**.
  - A staff user with no OTP is forced to set it up. Removing the OTP in the account console does not escape it.
  - Platform admins hold `staff` too. Customers never get OTP prompts.
- **The api checks it again** (defence in depth for SSO-cookie sessions created before the role was granted):
  - An `oidc-amr-mapper` on the `bookthesport-web` client puts `amr` in the access token.
  - The OTP Form and Direct-Grant OTP executions get reference value `otp`, the password forms `pwd`.
  - **T1 must probe first** that `amr` contains `otp` after a browser login, after an SSO-cookie re-login, and after a password grant with `totp`.
  - **Fallback if the mapper misbehaves:** a Level-of-Authentication flow (`conditional-level-of-authentication`, LoA 2 = OTP); the api checks `acr === '2'` and the web asks with `acr_values=2`. Record which was used.
- **The web reacts:** `me.staff && !me.twoFactor`, or any 403 `TWO_FACTOR_REQUIRED`, shows `TwoFactorRequiredView`. Its button runs `signinRedirect({ prompt: 'login' })`.
- **Realm export changes:**
  - Realm roles `staff` and `platform_admin` replace USER / TECH_ADMIN / PRODUCTS_ADMIN.
  - `browserFlow: "bts browser"`, `directGrantFlow: "bts direct grant"`.
  - `registrationAllowed`, `registrationEmailAsUsername`, `verifyEmail`, `resetPasswordAllowed` all `true`; `bruteForceProtected: true`.
  - `passwordPolicy: "length(8) and notUsername"`.
  - `internationalizationEnabled`, `supportedLocales ["cs","en"]`, `defaultLocale "cs"`.
  - `smtpServer { host: mailpit, port: 1025, from: no-reply@bookthesport.test }`.
  - `attributes.realmReusableOtpCode: "true"`. Dev only: e2e and curl reuse the code within 30 s. Production must be `false`.
  - The new confidential client is in §6.
- **Test users** get fixed `id`s, so the seed links `keycloakSubject` deterministically. Staff users get an OTP credential:

  ```json
  { "type":"otp", "userLabel":"dev",
    "secretData":"{\"value\":\"<raw>\"}",
    "credentialData":"{\"subType\":\"totp\",\"digits\":6,\"counter\":0,\"period\":30,\"algorithm\":\"HmacSHA1\"}" }
  ```

  The raw secret is `bts-dev-totp-<username>`, a test value that goes into dev-environment.md. Keycloak's HMAC key is the UTF-8 bytes of the value. An authenticator app takes base32 of it.

| user (password = username) | Keycloak `id` | realm roles | DB |
|---|---|---|---|
| test-customer | `00000000-0000-4000-8000-000000000101` | — | profiles at jih (+420 604 123 456, cs) and sever (+421 905 123 456, en) |
| test-claimer | `…000000000102` | — | none. Jih desk profile "Klára Dvořáková", e-mail test-claimer@example.com, unclaimed; the seed resets `userAccountId` to null on every run |
| test-reception | `…000000000201` | staff + OTP | StaffMember jih: reception |
| test-reception-refund | `…000000000202` | staff + OTP | jih: reception, canRefund, canExport |
| test-centre-admin | `…000000000203` | staff + OTP | jih: centre_admin |
| test-invited-reception | `…000000000204` | staff, no password and no OTP; required actions UPDATE_PASSWORD, CONFIGURE_TOTP | jih: reception, `invitationSentAt` set, `activatedAt` null |
| test-platform-admin | `…000000000301` | staff, platform_admin + OTP | none |

- **TOTP tooling:** `e2e/support/totp.ts` (node `crypto`, raw or base32 key) plus the CLI `e2e/scripts/totp.ts` (`npm run -s totp -- test-reception`). One implementation serves Playwright and curl.

## 5. Keycloak login theme (screen-sign-in)

**Recommendation:** a **FreeMarker theme `bookthesport`** (`parent=base`, no Keycloakify). It lives in `keycloak/themes/bookthesport/login/`.

- **Files:**
  - `theme.properties`: map the `kc*Class` properties to our classes.
  - Templates: `template.ftl`, `login.ftl`, `register.ftl`, `login-otp.ftl`, `login-config-totp.ftl`, `login-reset-password.ftl`, `login-update-password.ftl`, `login-verify-email.ftl`, `info.ftl`, `error.ftl`.
  - Copy: `messages/messages_{cs,en}.properties`.
  - Styles: `resources/css/bts.css`, plus a **generated** `resources/css/tokens.css` and Manrope woff2 (latin + latin-ext). The generator is `web/scripts/keycloak-theme-assets.ts`, which reads `web/src/app/tokens.ts` and `@fontsource-variable/manrope`. A vitest test asserts the committed CSS equals the generator output, so the token values exist in one place only.
- **Mounting:** compose mounts `./keycloak/themes/bookthesport:/opt/keycloak/themes/bookthesport:ro`, and the realm sets `loginTheme: bookthesport`. `start-dev` already disables the theme cache.
- **Why:** Keycloakify adds a second React build plus a jar pipeline for about ten pages. FreeMarker with properties-mapped classes gets the mockup's composition, tokens and fonts at a fraction of that cost. The default theme would break strict fidelity on a canonical screen.
- **Recorded deviations** (strict; they go in the LOCKED plan's running notes as this design decision):
  1. **No centre name, logo or colour on the Keycloak pages.** Keycloak templates cannot see the requesting centre host. The base accent and the BookTheSport wordmark fill the logo slot until `centre-look` decides a mechanism. Open question Q1.
  2. **Sign-up splits in two.** The Keycloak register page has first name + last name in one row, e-mail and password (with "Alespoň 8 znaků"). **Phone and the two consent cards move to the in-app onboarding**, in the same card and selectable style. Reason: consents and phone are per centre (ERD Choice 17, AUTH-1) and must be recorded in the api.
  3. **The "Po přihlášení se vrátíte k…" info card** appears only once `customer-booking` passes a return target.
- **"Zpět"** in the Keycloak pages calls `history.back()`.
- **Entry points:** `signIn()` = `signinRedirect({ ui_locales })`; `signUp()` = `signinRedirect({ prompt: 'create', ui_locales })`. T1 probes that Keycloak 26.4 honours `prompt=create`; if not, the fallback is the login page's "Vytvořit účet" link.
- **E-mails** (verify, reset, staff invite) use Keycloak's default email theme in cs/en (NFR-7). Branded e-mails come later.

## 6. API contract

All routes are centre-scoped (`@CentreScope` default `required`). Tag constants: `ME = 'me'`, `CUSTOMERS = 'customers'`, `STAFF = 'staff'`. Nullability: `T | null` means the key is present and nullable; `@NotRequired()` means the key may be omitted.

| Verb, route | Access | Request | Response | Errors |
|---|---|---|---|---|
| `GET /me` | `signedIn` | — | 200 `MeDto` | 401 |
| `POST /me/profile` | `signedIn` | `CreateMyProfileDto` | 201 `MyProfileCreatedDto` | 403 EMAIL_NOT_VERIFIED, 409 PROFILE_EXISTS, 400 VALIDATION_FAILED / INVALID_PHONE, 409 ACCOUNT_CONFLICT |
| `PATCH /me/profile` | `signedIn` | `UpdateMyProfileDto` | 200 `MyProfileDto` | 404 PROFILE_NOT_FOUND, 400 INVALID_PHONE |
| `PUT /me/consents/marketing` | `signedIn` | `{ granted: boolean }` | 204 | 404 PROFILE_NOT_FOUND |
| `POST /customers/walk-in` | `staff(reception)` | `CreateWalkInDto` | 201 `WalkInCustomerDto` | 400 INVALID_PHONE, 409 EMAIL_TAKEN |
| `GET /staff` | `staff(centre_admin)` | `StaffQueryDto extends PaginatedQuery` (pageSize default 50) | 200 `GetPaginatedDto(StaffMemberDto)` | — |
| `POST /staff` | `staff(centre_admin)` | `InviteStaffDto` | 201 `StaffMemberDto` | 409 STAFF_EXISTS, 503 IDENTITY_UNAVAILABLE |
| `PATCH /staff/{staffMemberId}` | `staff(centre_admin)` | `UpdateStaffDto` | 200 `StaffMemberDto` | 404, 409 LAST_CENTRE_ADMIN, 409 OWN_ACCESS_CHANGE |
| `POST /staff/{staffMemberId}/invitation` | `staff(centre_admin)` | — | 204 | 404, 409 STAFF_ALREADY_ACTIVE, 503 IDENTITY_UNAVAILABLE |

Every staff route also answers 401, 404 (non-staff or foreign centre), 403 TWO_FACTOR_REQUIRED and 403 FORBIDDEN (reception on an admin route).

**DTOs:**
- `MeDto { account: { id, email, emailVerified, firstName: string|null, lastName: string|null }, profile: MyProfileDto|null, claimableProfile: boolean, staff: { staffMemberId, role: StaffRole, canRefund, canExport }|null, platformAdmin: boolean, twoFactor: boolean }`
- `MyProfileDto { id, customerNumber, firstName, lastName, email: string|null, phone: string|null (E.164), language: Language, marketingConsent: boolean }`
- `MyProfileCreatedDto = MyProfileDto + { claimed: boolean, deskProfileHint: boolean }`
- `CreateMyProfileDto { firstName (1–100), lastName (1–100), phone: string|null, language: Language, acceptTerms: true (@IsIn([true])), marketingConsent: boolean }`
- `UpdateMyProfileDto { firstName?, lastName?, phone?: string|null, language? }`, all `@NotRequired()`.
- `CreateWalkInDto { firstName, lastName, phone (required), email?: @NotRequired }`
- `WalkInCustomerDto { id, customerNumber, firstName, lastName, phone, email: string|null }`
- `StaffMemberDto { id, firstName: string|null, lastName: string|null, email, role, canRefund, canExport, twoFactorActive (= activatedAt ≠ null), lastSignInAt: Date|null, invitationSentAt: Date|null, deactivatedAt: Date|null }`. A centre_admin returns `canRefund`/`canExport` as `true` (the screen shows "Vše").
- `InviteStaffDto { firstName, lastName, email, role, canRefund, canExport }`
- `UpdateStaffDto { role?, canRefund?, canExport?, deactivated?: boolean }`, all `@NotRequired()`.

**Semantics:**
- **`GET /me` does idempotent identity sync.** It upserts the UserAccount through the function, sets the linked profile's `emailNormalized` to the token e-mail (skips and logs on a conflict), and, for an active staff row when `twoFactor` is true, sets `lastSignInAt = auth_time` and `activatedAt = coalesce(activatedAt, now())`.
- **`PATCH /me/profile`** writes names to `Person(self)`; the e-mail is not editable here. Language precedence: profile language beats the stored `bts-language`, which beats the centre default.
- **`PUT /me/consents/marketing`** appends a ConsentRecord (`account_settings`) only when the value changes.
- **`POST /staff`** runs with `@ManualTenantTransaction()` (ADR draft F). Steps:
  1. `TenantDb.run`: is there an active member with this e-mail? → 409 STAFF_EXISTS.
  2. Keycloak: find the user by e-mail (`exact=true`); otherwise create it (`enabled`, names, `emailVerified=false`; the user id comes from the `Location` header). Grant realm role `staff`.
  3. `TenantDb.run`: sync the UserAccount; create the StaffMember, or reactivate a deactivated one with the new role and permissions.
  4. Keycloak: `execute-actions-email` with UPDATE_PASSWORD only for a new user, CONFIGURE_TOTP when no OTP, VERIFY_EMAIL when unverified; `client_id=bookthesport-web`, `redirect_uri=<centre origin>`, lifespan `INVITATION_LIFESPAN_HOURS` (72).
  5. `TenantDb.run`: set `invitationSentAt`.
  - A failure in step 4 still answers 201 with `invitationSentAt: null`; the UI offers "Poslat znovu".
- **`PATCH /staff/{id}`:** an admin changing their own role or deactivating themselves → 409 OWN_ACCESS_CHANGE. Demoting or deactivating the last active centre_admin → 409 LAST_CENTRE_ADMIN.
- **Deactivation** never removes the Keycloak `staff` role. Its only effect is that the person keeps being asked for OTP. Removing it needs a cross-centre view (Q6).
- **Phone:** `libphonenumber-js` (new api dependency). The default region comes from `phoneRegionFor(centre)`: CZK → CZ, EUR → SK (Q5). `phoneRaw` keeps the input. E-mail normalisation is `trim().toLowerCase()`.
- **`customerNumber`** defaults to `nextval('customer_number_seq')::text`, starting at 100001, one global sequence. A sequence cannot collide, so no unique violation aborts the request transaction. Imported numbers are kept by the import card.

**ErrorCode additions** (single owner T3; add cs + en `errors.*` copy in T7): `EMAIL_NOT_VERIFIED`, `PROFILE_EXISTS`, `PROFILE_NOT_FOUND`, `INVALID_PHONE`, `EMAIL_TAKEN`, `ACCOUNT_CONFLICT`, `TWO_FACTOR_REQUIRED`, `STAFF_EXISTS`, `LAST_CENTRE_ADMIN`, `OWN_ACCESS_CHANGE`, `STAFF_ALREADY_ACTIVE`, `IDENTITY_UNAVAILABLE`. A 503 keeps a generic message per ADR-0014; only the code is specific.

**Keycloak admin integration:** a hand-written client (blueprint c). Keycloak does publish an OpenAPI spec, but generating a client for the whole admin REST surface to call 5 endpoints is disproportionate; recorded in ADR draft B.
- Module `src/apis/keycloak-admin/`: `keycloak-admin.module.ts`, `keycloak-admin-auth.service.ts` (an `AuthService` subclass, client_credentials, token cached and self-refreshing), `keycloak-admin.service.ts` with `findUserByEmail`, `createUser`, `getUser`, `hasOtpCredential`, `grantStaffRole`, `sendSetupEmail`, each with `catchError` → `AppException(503, IDENTITY_UNAVAILABLE)`, and `keycloak-admin.mapper.ts`.
- New env vars (Joi + `AppConfigService.keycloakAdmin` getter + `.example.env` + `test/config/.env.test` pointing at `http://localhost/kc`): `KEYCLOAK_BASE_URL`, `KEYCLOAK_REALM`, `KEYCLOAK_ADMIN_CLIENT_ID=bookthesport-api-admin`, `KEYCLOAK_ADMIN_CLIENT_SECRET`, `KEYCLOAK_WEB_CLIENT_ID=bookthesport-web`, `INVITATION_LIFESPAN_HOURS=72`.
- Realm client `bookthesport-api-admin`: confidential, service accounts only. Its service-account user gets realm-management `view-users`, `query-users`, `manage-users`. The dev secret `bookthesport-api-admin-dev-secret` is a placeholder; stage and production take it from the CI secret template.
- The code only ever grants the role `staff`: the client could technically grant `platform_admin` (risk R3).

## 7. Schema delta (one model, two forms)

**Migration A** `…_identity_accounts`: generated, plus a hand-SQL block (ADR-0010 exceptions: RLS, partial index, CHECK, function, sequence, grants).

```prisma
enum StaffRole      { reception centre_admin  @@map("staff_role") }
enum PersonRelation { self child partner other @@map("person_relation") }
enum ConsentKind    { terms privacy marketing  @@map("consent_kind") }
enum ConsentSource  { sign_up account_settings desk imported @@map("consent_source") }

/// Platform-level (no RLS); bts_app reads only, writes via app_sync_user_account (ADR draft C).
model UserAccount {
  id String @id @default(uuid(7)) @db.Uuid
  keycloakSubject String @unique @map("keycloak_subject")
  email String @unique                     // lower-cased, CHECK (Choice 22)
  firstName String? @map("first_name")
  lastName  String? @map("last_name")
  staffMemberships StaffMember[]
  customerProfiles CustomerProfile[]
  createdAt/updatedAt/deletedAt (verbatim)
  @@map("identity_user_account")
}
model StaffMember {   // tenant
  id uuid(7); centreId; userAccountId @db.Uuid
  role StaffRole; canRefund Boolean @default(false); canExport Boolean @default(false)
  invitationSentAt DateTime? @db.Timestamptz(3); activatedAt DateTime? @db.Timestamptz(3)
  lastSignInAt DateTime? @db.Timestamptz(3); deactivatedAt DateTime? @db.Timestamptz(3)
  centre Centre @relation(onDelete: Restrict); userAccount UserAccount @relation(onDelete: Restrict)
  audit block + updatedBy String? @map("updated_by")   // actor UserAccount id, not e-mail (NFR-11)
  @@unique([centreId, userAccountId]); @@unique([centreId, id]); @@map("identity_staff_member")
}
model CustomerProfile {   // tenant — this card's subset of the approved attributes
  id; centreId; userAccountId String? @db.Uuid (plain FK → platform table, onDelete: SetNull)
  customerNumber String @map("customer_number")        // DEFAULT nextval (hand SQL)
  emailNormalized String? ; phoneE164 String? ; phoneRaw String? ; language Language
  people Person[]; consents ConsentRecord[]
  audit block + updatedBy
  @@unique([centreId, userAccountId]); @@unique([centreId, customerNumber]); @@unique([centreId, emailNormalized])
  @@index([centreId, phoneE164]); @@unique([centreId, id]); @@map("customer_profile")
}
model Person {   // tenant
  id; centreId; customerProfileId; relation PersonRelation @default(self)
  firstName; lastName; dateOfBirth DateTime? @db.Date   // AUTH-2: never asked in this card
  profile CustomerProfile @relation(fields:[centreId, customerProfileId], references:[centreId, id], onDelete: Restrict)
  audit block + updatedBy; @@unique([centreId, id]); @@map("customer_person")
}
model ConsentRecord {   // tenant, append-only
  id BigInt @id @default(autoincrement()); centreId; customerProfileId
  kind ConsentKind; granted Boolean; source ConsentSource; termsVersion Int?; givenAt DateTime @db.Timestamptz(3)
  composite relation → CustomerProfile (Restrict); audit block
  @@index([centreId, customerProfileId, kind, givenAt]); @@unique([centreId, id]); @@map("customer_consent")
}
CentreSite: + termsVersion Int @default(1) @map("terms_version")   // approved ERD attribute, implemented now
```

`importBatchId` and the remaining approved profile attributes (`mergedIntoId`, block fields, pick mode, `lastActivityAt`, `anonymisedAt`, …) stay pending and arrive with their cards.

**Hand SQL:**
- `SELECT app_enable_tenant_rls(…)` for `identity_staff_member`, `customer_profile`, `customer_person`, `customer_consent`.
- `REVOKE INSERT, UPDATE, DELETE ON identity_user_account FROM bts_app`.
- `app_sync_user_account`: `SECURITY DEFINER SET search_path = pg_catalog, public`, `INSERT … ON CONFLICT (keycloak_subject) DO UPDATE SET email, first_name, last_name, updated_at RETURNING id`, id from `gen_random_uuid()`. `REVOKE EXECUTE … FROM PUBLIC; GRANT EXECUTE … TO bts_app, bts_platform`. An e-mail clash with another subject raises 23505, which the service maps to 409 ACCOUNT_CONFLICT.
- `CREATE SEQUENCE customer_number_seq START 100001`, plus a column default.
- `CREATE UNIQUE INDEX customer_person_one_self ON customer_person (centre_id, customer_profile_id) WHERE relation = 'self'`.
- CHECKs:
  - `identity_user_account.email = lower(btrim(email))`
  - `customer_profile.email_normalized = lower(btrim(email_normalized))`
  - `phone_e164 ~ '^\+[1-9][0-9]{6,14}$'`
- `REVOKE UPDATE, DELETE ON customer_consent FROM bts_app` (append-only).

**Migration B** `…_drop_demo_item`: drop the sample table. The invariants spec loses its `demo_item` allowlist entry and gains assertions on the function (SECURITY DEFINER, fixed search_path, EXECUTE only for bts_app and bts_platform), on bts_app having no write grants on `identity_user_account`, and on bts_app having no UPDATE or DELETE on `customer_consent`.

**ERD delta** (`api-dev` lands it with the schema; `Last updated` goes to accounts-sign-in):

```mermaid
  UserAccount { uuid id PK; string keycloakSubject UK; string email UK "lower-cased, CHECK"; string firstName "nullable, mirrored from Keycloak"; string lastName "nullable, mirrored" }
  StaffMember { …existing…; timestamptz invitationSentAt; timestamptz activatedAt "first 2FA sign-in"; timestamptz lastSignInAt "token auth_time" }
  CustomerProfile { …; string customerNumber UK "per centre; default from customer_number_seq, imported kept" }
```

- **Entities rows:** UserAccount Purpose adds "mirrors the Keycloak name; written only through `app_sync_user_account`"; StaffMember adds "invitation, activation (first 2FA sign-in) and last sign-in for the staff screen". Spec refs as now, plus AUTH-4.
- **New Design choices:**
  - **21.** UserAccount mirrors the login name. Alternative: Keycloak admin-API enrichment at read time. Why: ADR-0010 forbids external calls inside the tenant transaction, and GDPR-4 already defines the login as e-mail + password + name.
  - **22.** E-mail as lower-cased `text` + CHECK instead of `citext`. Same semantics; no extension or Prisma preview feature.
  - **23.** StaffMember's activation and last-sign-in columns. Alternative: read Keycloak credentials and events. Why: no admin-API reads per list, and "Aktivní" means "has signed in with 2FA here".
- **Enums:** StaffRole, PersonRelation, ConsentKind and ConsentSource implemented, values unchanged.

**Seed** (`api/prisma/seed/identities.seed.ts`, idempotent, exports `TEST_IDENTITIES`):
- UserAccounts for the table in §4, and the StaffMembers. test-centre-admin and the two reception users have `activatedAt` and `lastSignInAt` set.
- Profiles:
  - test-customer at jih ("Jana Nováková") and at sever ("Jana Novakova", en). No date of birth or address (AUTH-2). Consents: terms, privacy, `sign_up`.
  - Walk-in "Petr Novák", +420 777 123 456, no e-mail, no account, at jih.
  - The test-claimer desk profile at jih (claim fixture, reset every run).

## 8. Web

**Auth:**
- `src/auth/RequireSignIn.tsx` calls `signinRedirect` in a `useEffect` with a ref guard, never during render. It deletes `ProtectedRoute.tsx`, `role.enum.ts` and `useRoles.ts`.
- `oidc.ts`: `onSigninCallback` navigates to the validated `state.returnTo` (must start with `/`, not `//`, else `/`).
- `src/auth/useAuthActions.ts` exposes `signIn` / `signUp` / `signOut`: `ui_locales` from the i18n language; `prompt: 'create'` for sign-up; sign-out clears the query cache and calls `signoutRedirect`.
- `src/auth/useMe.ts` wraps the generated `GET /me` hook, `enabled: isAuthenticated`, query key per `sub`.
- Route guards:
  - `RequireProfile` sends `profile === null` to `/profile/complete`.
  - `RequireStaff({ minRole })` shows `NotFoundView` when there is no staff row, `TwoFactorRequiredView` when `!twoFactor`, `ForbiddenView` when the role is too low.
  - A global axios / query error hook turns 403 `TWO_FACTOR_REQUIRED` into the 2FA view.

**Routes** (`app/routes.ts`): `PROFILE_ROUTE='/profile'`, `PROFILE_COMPLETE_ROUTE='/profile/complete'`, `ADMIN_STAFF_ROUTE='/admin/staff'`. `/demo` and `features/demo` go. `IndexRedirect` sends staff to `/admin/staff`, everyone else to `/profile`; a guest is redirected to sign-in, keeping `?code&state`.

**Shells:**
- `app/CustomerLayout.tsx`: desktop `cd-top` with logo + name; phone bottom tabbar with only the implemented entry (Profil).
- `app/StaffLayout.tsx`: sidebar with logo, "Personál" only, and the `who` block (name + role).
- Later cards add nav items. `AppLayout.tsx` is replaced.

**Feature `features/account/`:**
- `ProfileCompleteView`: onboarding. Phone field, the terms + privacy selectable card (required), the marketing card (optional), the claimed / desk-hint copy, and a link to the terms once TEN-6 exists (Q3).
- `ProfileView` (screen-account-profile, desktop two-column cards): identity card with an edit dialog for name and phone; Jazyk segmented control (applies immediately, writes `bts-language`, calls PATCH `language`, sets `<html lang>`); Vzhled segmented control through MUI `useColorScheme().setMode`, remembered on the device (deviation: the mockup says "in the account", Q7); Upozornění with only "Novinky a nabídky centra" (marketing consent); Moje data with only "Odhlásit se".
- `useApplyProfileLanguage`: after `/me` loads, the profile language wins and is written to local storage.

**Feature `features/staff/`** (screen-admin-staff):
- `StaffView`: table with name + e-mail, role, extra permissions (badges, or "Vše" for an admin), 2FA badge (`Aktivní` from `b-checked`, `Čeká na nastavení` from `b-unpaid`), last sign-in in the centre timezone, and a row action menu (edit, resend invitation, deactivate or reactivate). Deactivated rows are muted with a "Deaktivován" badge. The two role cards sit below. The header reads "N lidí · přihlášení vždy dvěma faktory".
- `StaffDialog`: invite or edit. Name, e-mail (read-only in edit), role as a single-select card pair, Refundace / Export switches (disabled and checked for an admin), the 2FA note, and Zrušit / Poslat pozvánku (edit: Uložit).

**i18n:** `auth.*`, `account.*`, `staff.*`, `nav.*`, `errors.<NEW_CODES>`, cs + en, every string through `t()`.

**Boundaries:** enable `features-not-to-each-other`, and add `auth-not-to-features` (`^src/auth/` → `^src/features/`).

## 9. Tasks

At most 3 agents in parallel. Phase A: T1 ∥ T2. Phase B: T3 ∥ T6. Phase C: T4 ∥ T5 (∥ T10). Phase D: T7, then T8. Phase E: T9.

**T1 (api-dev): Keycloak realm and dev stack.**
- Files: `keycloak/realm-export.json` (roles, the two flows with amr reference configs, amr mapper, `bookthesport-api-admin`, users with fixed ids and OTP, registration / verify / reset / i18n / SMTP / password policy / brute force / reusable OTP); `docker-compose.yml` (adds `mailpit` = `axllent/mailpit:v1.27` on 1025 and 8025; the theme mount comes in T6); `e2e/support/totp.ts`, `e2e/scripts/totp.ts`, the `totp` script in `e2e/package.json`, knip entry.
- Re-import: `docker compose up -d --force-recreate keycloak`. Keycloak has no volume, so PostgreSQL is untouched.
- **Probe first, record in the running notes:** `amr` after browser, SSO-cookie and password+`totp` logins; `prompt=create`; whether the service account can grant realm roles. Use the fallback if needed.
- Accept:
  - Password grant for test-reception without `totp` → `invalid_grant`.
  - With `totp` → a token whose `amr` contains `otp`.
  - test-customer → a token with no OTP needed.
  - A client_credentials token for `bookthesport-api-admin` can `GET /admin/realms/bookthesport/users?email=…`.
  - Mailpit UI is reachable on 8025.
- Runtime evidence: those `curl` transcripts. `e2e npm run verify` green.

**T2 (api-dev): schema, migrations, seed, ERD.**
- Files: `api/prisma/schema.prisma`, migrations A and B, `api/prisma/seed/identities.seed.ts`, `api/prisma/seed/index.ts`, `api/test/tenancy/tenancy-invariants.e2e-spec.ts`, `docs/erd.md`.
- Drift check: `migrate dev --create-only` must come out empty.
- Accept: the invariants spec passes with the new tables, function and grants. The seed runs twice with no diff. On real PostgreSQL as `bts_app`: `INSERT INTO identity_user_account` fails; `SELECT app_sync_user_account(…)` succeeds; `UPDATE customer_consent` fails.
- Runtime evidence: the psql transcript plus seed counts.

**T3 (api-dev): authz core.** Depends on T2.
- New: `api/src/auth/authorization/{access.decorator.ts, access.guard.ts, staff-role.enum.ts (StaffRoleEnum → OpenAPI StaffRole), staff-access.reader.ts, actor-context.store.ts}`.
- Updated: `jwt.types.ts`, `jwt.strategy.ts` (`emailVerified`, `amr`, `authTime`), `auth.module.ts` (4th guard), `common/dto/error.dto.ts` (all new codes), health and centre-context controllers.
- Deleted: `roles.*`, `role.enum.ts`, `src/demo/`, `test/demo/`; `app.module.ts` updated.
- Tests: `test/utils/auth.utils.ts` rewritten (`getAuthHeader(identity: TestIdentity, { twoFactor?, emailVerified? })` from `TEST_IDENTITIES`), `test/utils/security.utils.ts` (`expectSignedIn`, `expectStaffProtected(app, method, url, { minRole })`), `test/auth/access.e2e-spec.ts` with a probe controller through `createTestApp({ imports })`, `test/auth/route-access-inventory.e2e-spec.ts`.
- Accept: deny-by-default holds; the 401, 404, 403 TWO_FACTOR_REQUIRED and 403 FORBIDDEN matrix holds; a deactivated row gives 404; jih staff at a sever host gives 404.
- Runtime evidence: a TOTP token for test-reception hitting a dev-only probe is not possible, so the evidence is `npm run verify` plus `curl -H 'Host: jih.localhost' localhost:8080/health` (public) and an unauthenticated `/me` → 401. The full staff evidence lands in T4 and T5.

**T4 (api-dev): identity and customer module.** Depends on T3.
- Files: `api/src/identity/{identity.module.ts, user-account.service.ts}`; `api/src/customer/{customer.module.ts, config.ts, me.controller.ts, me.service.ts, me.dto.ts, me.mapper.ts, walk-in.controller.ts, walk-in.service.ts, walk-in.dto.ts, walk-in.mapper.ts, consent.service.ts, phone.ts}`; the `libphonenumber-js` dependency.
- Tests: `test/customer/me.e2e-spec.ts`, `test/customer/walk-in.e2e-spec.ts`.
- Accept:
  - `/me` for each identity; onboarding creates a profile, a person and the consents.
  - Verified e-mail match → `claimed`. Phone match → `deskProfileHint` and **no link**. Unverified → 403.
  - PATCH language persists. The marketing toggle appends only on change.
  - Walk-in: reception and admin get 201; a customer gets 404; INVALID_PHONE; EMAIL_TAKEN.
  - Profiles are isolated per centre (test-customer at jih vs sever shows different phones).
- Runtime evidence: curl with real tokens:
  - `GET /me` as test-customer at jih and at sever (different phones).
  - As test-claimer: `GET /me` (`claimableProfile: true`), then `POST /me/profile` (`claimed: true`).
  - As test-reception with TOTP: `POST /customers/walk-in`.
  - test-reception at `Host: sever.localhost` → 404.

**T5 (api-dev): staff module and Keycloak admin.** Depends on T3; parallel with T4.
- Files: `api/src/apis/keycloak-admin/*`; `api/src/staff/{staff.module.ts, config.ts, staff.controller.ts, staff.service.ts, staff.dto.ts, staff.mapper.ts}`; `api/src/tenancy/manual-tenant-transaction.decorator.ts` plus the interceptor honouring it; config schema, service getter, `.example.env`, `.env.test`; `test/mocks/keycloak-admin.mock.ts` (asserts the client_credentials body and the Bearer header); `test/staff/staff.e2e-spec.ts`.
- New dependency-cruiser rules in `api/.dependency-cruiser.cjs`: `keycloak-admin-only-from-staff` and `customer-staff-isolated`.
- Accept:
  - Invite for a new user, for an existing customer, and reactivation of a deactivated member.
  - STAFF_EXISTS. Keycloak down → 503 on create; mail step failing → 201 with `invitationSentAt: null`.
  - LAST_CENTRE_ADMIN, OWN_ACCESS_CHANGE.
  - Reception → 403 on admin routes; foreign centre → 404.
  - The request transaction is not open during Keycloak calls (asserted with a probe).
- Runtime evidence: as test-centre-admin with TOTP:
  - `POST /staff` for `qa-invite-<ts>@example.com`; Mailpit shows the setup e-mail; Keycloak has the user with role `staff`.
  - `PATCH` refund on; `GET /staff`.
  - test-reception on `GET /staff` → 403.

**T6 (web-dev): Keycloak login theme.** Depends on T1.
- Files: `keycloak/themes/bookthesport/login/**`, `web/scripts/keycloak-theme-assets.ts`, the `keycloak-theme` script in `web/package.json`, `web/src/app/keycloakThemeAssets.test.ts`, the compose mount, realm `loginTheme`.
- Accept: the 8-item checklist against screen-sign-in on phone and desktop, with the deviations from §5 recorded. cs/en follow `ui_locales`. The OTP setup and OTP pages are styled. Touch targets ≥ 44 px.
- Runtime evidence: built-in browser or Playwright through jih → sign in, sign up (`prompt=create`), reset password (e-mail in Mailpit), and OTP for test-reception; screenshots at 390 px and 1280 px.

**T7 (web-dev): auth flow, shells, account.** Depends on T4 (regenerated client), with T6 in place.
- Files: the §8 auth files, `app/{router.tsx, routes.ts, IndexRedirect.tsx, CustomerLayout.tsx, StaffLayout.tsx, providers.tsx}`, `features/account/**`, `i18n/language.ts`, locales, `test/mocks` and fixtures, `web/.dependency-cruiser.cjs`. Remove `features/demo` and the demo mocks.
- Component tests: the guards (no navigation during render), onboarding validation, language persistence, the error-code copy.
- Accept: no React "update during render" warning. Strict checklist for screen-account-profile (implemented sections) and onboarding.
- Runtime evidence: an agent-browser or Playwright pass:
  - test-customer at jih sees its profile; switches to English, reloads, and English persists.
  - The same user at sever sees the other phone.
  - A new sign-up with Mailpit verification gets onboarding, then the profile.
  - test-claimer gets the "claimed" copy.

**T8 (web-dev): staff screen.** Depends on T5 and T7.
- Files: `features/staff/**` and its tests.
- Accept: the strict checklist for both screen-admin-staff states; reception sees ForbiddenView; test-reception at sever sees NotFound; the 2FA-required view appears for a session without OTP.
- Runtime evidence: as test-centre-admin with TOTP through real login: list, invite (Mailpit), edit role, toggle refund, deactivate and reactivate.

**T10 (mobile-dev, mechanical):** remove `mobile/src/features/demo`, `mobile/src/auth/{role.enum.ts, useRoles.ts}` and their tests/mocks; `npm run generate-api`; `mobile npm run verify` green. No new screens. RN-Web smoke check that the app still boots.

**T9 (quality-engineer):** fresh stack (compose, migrations, seed, api, web). Verify AUTH-1, AUTH-2, AUTH-4, AUTH-5, XC-3, XC-15, GDPR-3, NFR-7 and §2.2 Refund/Export as grants. Commit:
- `e2e/web/specs/accounts-sign-in.spec.ts`: sign-up + Mailpit + onboarding + consents; two-centre profiles; language persistence; e-mail claim and phone hint; logout.
- `e2e/web/specs/staff.spec.ts`: TOTP login; foreign-centre 404; reception forbidden; invite through to the invitee setting a password and configuring TOTP from the manual key (base32, via the `totp` helper), then signing in and showing "Aktivní".
- Update `platform-foundation.spec.ts` (`test-products-admin` / `/demo` → test-customer / `/profile`).
- Add `e2e/web/support/mailpit.ts`.

**Security test plan** (T3–T5 specs):
- Every route: 401 without a token and with a garbage token.
- Staff routes: 404 for a customer, for a platform admin and for foreign-centre staff; 403 TWO_FACTOR_REQUIRED for a token without `otp`; 403 FORBIDDEN for reception on admin routes; 404 for a deactivated member.
- Whitelist 400s on every body (unknown field, `acceptTerms: false`, `role: 'platform_admin'`).
- Mass-assignment: `userAccountId` / `centreId` in bodies → 400.
- Response shape: `/me` never contains another centre's profile; StaffMemberDto has no `keycloakSubject`.
- MSW asserts the Keycloak admin token request and the Bearer header.

## 10. ADR drafts (for `/wiki-sync`, append-only)

- **ADR-0016 — Declarative access with one global AccessGuard.** `AccessGuard` replaces `RolesGuard` (4th global guard). `Access.signedIn()` / `Access.staff(minRole)` (later `staffPermission`, `platformAdmin`), deny by default, checked by an e2e route inventory. A staff route reads `StaffMember` through `TenantDb.run` on every request: no active membership at this centre → 404 (XC-3); token without `otp` in `amr` → 403 TWO_FACTOR_REQUIRED; role too low → 403. Supersedes ADR-0001's placeholder-role deviation; implements ADR-0003. Why: instant revocation, one decision point, foreign-centre staff indistinguishable from nonexistent routes.
- **ADR-0017 — Staff 2FA and invitations through Keycloak.** The realm role `staff` marks every account that must use 2FA (centre staff and platform admins). The custom flows `bts browser` / `bts direct grant` require the OTP form under "Condition – user role staff". The api re-checks `amr` (fallback: LoA/`acr` if the probe fails). Staff are invited through the Keycloak admin REST API by the service-account client `bookthesport-api-admin`: find or create the user, grant `staff`, send `execute-actions-email` (UPDATE_PASSWORD / CONFIGURE_TOTP / VERIFY_EMAIL). The client is hand-written (blueprint c) because 5 calls do not justify generating the whole admin API. Clarifies ADR-0003: Keycloak never receives centres, roles or grants; the only write is user creation plus the single marker role. Why: XC-15 enforced by the IdP and verified by the api; staff created by the centre admin (AUTH-4).
- **ADR-0018 — Platform identity rows written through a SECURITY DEFINER function.** `identity_user_account` stays read-only for `bts_app`; `app_sync_user_account(subject, email, first, last)` (fixed search_path, EXECUTE only for bts_app and bts_platform) upserts it, and the invariants spec checks it. UserAccount mirrors e-mail and name from the token on `GET /me` and at invite. Why: the tenant runtime role never gets general write access to platform tables (ADR-0010), and the staff list needs names without admin-API calls inside the request transaction.
- **ADR-0019 — Sign-up in two steps; Keycloak theme in the base design.** Keycloak registers the shared login (names, e-mail, password, verified e-mail, reset). The centre profile with phone, language and the terms / privacy / marketing consents is created in the app on first sign-in at each centre (`POST /me/profile`), where ConsentRecords are written. The login pages use the FreeMarker theme `bookthesport` (parent `base`), with tokens and fonts generated from `web/src/app/tokens.ts`. Centre branding on Keycloak pages is deferred to centre-look. Why: consents and phone are per centre (AUTH-1, ERD Choice 17), and Keycloak cannot see the requesting centre; Keycloakify was rejected as disproportionate.
- **ADR-0020 — Dev stack for sign-in.** Adds Mailpit (SMTP 1025, UI/API 8025) for Keycloak mail; mounts the theme; gives test users fixed Keycloak ids (matched by the seed) and seeded TOTP secrets (raw `bts-dev-totp-<user>`, codes from `npm run totp` in `e2e/`); sets `realmReusableOtpCode=true` in the **dev realm only**. The realm re-imports with `docker compose up -d --force-recreate keycloak`, without wiping PostgreSQL. Why: real-identity verification (QA doctrine pt 3) for 2FA users and e-mail flows.
- **ADR-0021 — Routes with manual tenant transactions.** `@ManualTenantTransaction()`: the centre resolves and the guards run, but no request transaction opens; each database step is a `TenantDb.run(centreId, fn)`. Used for routes that call external services (staff invite and resend). Extends ADR-0010 and the "Long work outside the request transaction" pattern, which with `@CentreScope('none')` has no centre to run against. Why: no database connection held during Keycloak calls.
- Also for `/wiki-sync`: the patterns entry "Long work outside the request transaction" gains the manual-transaction variant, and dev-environment.md gets the new users, TOTP, Mailpit and curl recipe.

**Dependency-cruiser rules decided here:**
- api: `keycloak-admin-only-from-staff`, from `^src/(?!staff/|apis/keycloak-admin/)` to `^src/apis/keycloak-admin/`.
- api: `customer-staff-isolated`, `^src/customer/` ↔ `^src/staff/` (both may use `src/identity/`).
- web: `features-not-to-each-other` (enable, comment cites ADR-0016) and `auth-not-to-features`.

## 11. Open questions

- **Q1** Centre branding on the Keycloak pages: options are a per-centre theme variable, or the theme loading `/api/centre-context` from the validated `redirect_uri` origin. Owner: centre-look.
- **Q2** Staff 2FA recovery (lost phone): an admin-triggered OTP reset through the admin API. Owner: centre-administration or platform-administration.
- **Q3** Terms and privacy text and link at onboarding: `termsVersion` is 1 with no text until TEN-6. Must be done before the first live centre. Owner: centre-look.
- **Q4** Production realm: direct grants off, reusable OTP off, real SMTP, per-host redirect URIs. Owner: hosting / platform-administration.
- **Q5** Default phone region taken from the currency (CZK → CZ, EUR → SK) until Centre gets a country (PLT-1).
- **Q6** Removing the Keycloak `staff` role when a person has no active membership at any centre needs a cross-centre (`bts_platform`) view. Owner: platform-administration.
- **Q7** Appearance is remembered on the device, not in the account (mockup note). The owner may want it in the account; that would be a profile or account column.
- **Q8** For ADM-5: staff invite / role / permission / deactivation writes must emit AuditLogEntry once centre-administration lands. A binding invariant on that card.

## 12. Risks

- **R1** The `amr` mapper's behaviour with SSO cookies and direct grant is unproven. T1 probes it; the fallback is the LoA/`acr` design.
- **R2** Hand-authoring flow JSON in the realm export is error-prone. Build the flows in the admin console of the running Keycloak, export with `GET /admin/realms/bookthesport/authentication/flows` plus executions, and paste them into the realm export.
- **R3** The service account's `manage-users` can grant any realm role, including `platform_admin`. Mitigations: the code grants only `staff`, the secret comes from the secret store, and a later move to Keycloak fine-grained admin permissions v2 is an option.
- **R4** `GET /me` writes (identity sync). It is idempotent and inside the request transaction; documented in the API description.
- **R5** Two admins demoting each other at the same moment could leave zero admins. No hard locks are allowed, so this is accepted; the platform admin can invite a new first admin.
- **R6** Removing the api `demo` module breaks mobile until T10 lands, so T10 must merge in the same phase.
- **R7** The e2e invite flow depends on Keycloak's OTP-setup page markup (manual-key mode). The theme in T6 must keep a stable `data-testid` on the secret.

Relevant paths:
- `C:/Users/Ady/Projects/BookTheSport/.wiki/features/accounts-sign-in.md`
- `C:/Users/Ady/Projects/BookTheSport/docs/erd.md`
- `C:/Users/Ady/Projects/BookTheSport/keycloak/realm-export.json`
- `C:/Users/Ady/Projects/BookTheSport/docker-compose.yml`
- `C:/Users/Ady/Projects/BookTheSport/api/src/auth/auth.module.ts`
- `C:/Users/Ady/Projects/BookTheSport/api/src/tenancy/tenant-db.service.ts`
- `C:/Users/Ady/Projects/BookTheSport/api/test/tenancy/tenancy-invariants.e2e-spec.ts`
- `C:/Users/Ady/Projects/BookTheSport/web/src/auth/ProtectedRoute.tsx`
- `C:/Users/Ady/Projects/BookTheSport/web/src/app/router.tsx`
- `C:/Users/Ady/Projects/BookTheSport/e2e/web/specs/platform-foundation.spec.ts`
- `C:/Users/Ady/Projects/BookTheSport/mobile/src/auth/role.enum.ts`
