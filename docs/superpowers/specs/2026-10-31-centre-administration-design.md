# Centre administration — design (2026-10-31)

Card: `.wiki/features/centre-administration.md`. Effective fidelity: **strict** (card `inherit`, CLAUDE.md `VISUAL_FIDELITY: strict`). ERD: `docs/erd.md` (Approved 2026-10-29), diagram 1 (P1) and the payments diagram (ADM-4). Designs this one builds on: `2026-10-29-accounts-sign-in-design.md` (staff, ADM-2), `2026-10-29-centre-look-design.md` (the audit log's write side, ADM-3), `2026-10-30-customers-design.md` (personal-data log), `2026-10-30-reception-calendar-design.md` (booking events), `2026-10-31-customer-data-gdpr-design.md` ("GDPR §n"). No question needs the owner (§14).

**This card is nearly done.** ADM-1, ADM-2 and ADM-3 are built by other cards. What is left for P1 is the screen that reads the audit log, the staff writes it does not yet contain, and the lost-authenticator reset this card inherited. ADM-4 is P2 and needs Payments to mean anything, so it is specified here (§2.5) and runs with that card.

## 1. Intent, goals, non-goals

**Intent.** A centre admin can see who did what at their centre and find it quickly: bookings, money, customers, settings, and every view of a customer's data. A staff member who loses a phone can get back in without BookTheSport's help.

**In scope (P1)**
- **ADM-5** a searchable, read-only log over the three existing append-only sources, with a CSV.
- **ADM-2 / accounts-sign-in binding note** staff invite, role, permission and deactivation writes emit audit entries.
- **XC-26 / XC-16** "every change is audited": a route-inventory spec makes every staff mutation declare where it is logged (§5.2), and it closes the two gaps found: walk-in create and duplicate dismissal.
- **Lost authenticator** (open question, reassigned here): an admin-triggered reset, plus a platform path for a sole admin.
- **ADM-1** the one remaining navigation entry; everything else exists (§1.1).

**Out of scope (owner card)**
- ADM-4 tasks [payments], with `Activity` payment methods (BKG-3): §2.5.
- Refund rows in the log [payments]: the source and category are ready (§3.3).
- "Benefitní karty" navigation entry [benefit-cards T7]; "Produkty" [passes-memberships-vouchers]; "Firma a platby" [ADM-4].
- The reader of `PersonalDataAccess` as a per-customer screen: the log's customer filter is that reader.
- Staff management, look, details: built.

### 1.1 Already met: not in the tasks

| Requirement | Evidence on `main` |
|---|---|
| ADM-1 activities, resources, add-ons | `src/catalogue/*`, `web/src/features/catalogue/`, `ADMIN_RESOURCES_ROUTE` |
| ADM-1 opening hours, closures | `src/catalogue/opening-hours`, `closures`, `ADMIN_OPENING_HOURS_ROUTE` |
| ADM-1 price lists, customer groups | `src/pricing/*`, `ADMIN_PRICE_LISTS_ROUTE`, `ADMIN_CUSTOMER_GROUPS_ROUTE` |
| ADM-1 cancellation and booking rules | `src/booking/rules/booking-rules.service.ts`, `web/src/features/booking-rules/` (per-field `AutosaveCell.tsx`), `ADMIN_BOOKING_RULES_ROUTE` |
| ADM-1 benefit card providers | `src/benefit-cards/providers/*`; web with benefit-cards T7 |
| ADM-1 payment methods per activity, **in P1 terms** | Pay at the desk per activity and group (`PayLaterCard.tsx`) and benefit coverage per activity (`BenefitCoverage`). They are the only methods v1 has. The rest of `Activity.paymentMethods` is BKG-3 with Payments, and the card's seed line "card, credit, pass" moves there. |
| ADM-2 staff, roles, Refund and Export | `src/staff/*`, `web/src/features/staff/`; 2FA by ADR-0016 |
| ADM-3 look and public details | `src/site/*`, `ADMIN_LOOK_ROUTE`, `ADMIN_LOOK_DETAILS_ROUTE` |
| XC-26 settings audited with old and new values | `AuditService` on activity, resource, add-on, schedule, exception, closure, group, price list, settings, policy, site, photo, kiosk, provider, coverage |
| Customer writes audited, no personal values | ADR-0063 on contact, block, note, membership, merge |
| Bookings and money facts | `BookingEvent` (BKG-10) with actor and details: status changes, moves, fees, waivers, limit lifts, check-in |
| Views of personal data | `PersonalDataAccess` (ADR-0061, ADR-0062) |
| Append-only, RLS | `bts_app` and `bts_platform` have no UPDATE or DELETE on these tables, except what ADR-0034 and GDPR §3.3 state |

## 2. Domain model

### 2.1 ADM-1: one admin area
`StaffLayout.tsx` already is it. This card adds "Audit log" after "Přístup podpory" as drawn. No index page: the drawn navigation is the index, and `screen-admin-resources` is the entry point (`ADMIN_RESOURCES_ROUTE`).

### 2.2 ADM-5: the log is a read over three sources, not a new table (architect's call 1)

| Source | Rows shown | Why it stays where it is |
|---|---|---|
| `audit_log_entry` | All of the centre's (platform actions have a null centre and are invisible, ADR-0028) | The write path exists |
| `booking_event` | `actor_kind = 'staff'` only: ADM-5 is staff actions; a customer's own cancellation is on the booking | BKG-10's history already says who did what, with money in `details` |
| `audit_personal_data_access` | All kinds, **except** staff `export` rows without a customer filter (the single `CustomerExport` entry stands for them, GDPR §2.5). With a customer filter they show: that is how "who exported this person" is answered. | Spec XC-16 |

A union in one raw query, with a single `category` computed per row, ordered by `created_at DESC, source, id DESC`, offset-paged with the standard envelope (the mockup's "7 z 248 záznamů" and "Načíst další"). **A date window is mandatory, so counting stays cheap:** default the last 30 days, at most 92, in centre-local days converted through `local-time.ts`. `created_at` on these tables is `timestamp(3)` holding UTC: compare to UTC instants, or every row near midnight lands on the wrong day.

**Search** = category + date window + staff member (`AppSelect`, an open-ended list, a dropdown) + customer (the existing `CustomerSearchField` picker). Free text over JSON is not offered: nothing indexes it, and a text box would need a personal value in a query string.
- Customer filter: `PersonalDataAccess.customerProfileId`, `AuditLogEntry` of `CustomerProfile` by `entityId`, of `CustomerNote` and `CustomerGroupMembership` by `customerProfileId` in their values (notes write it; the membership audit gains it in T1), and `BookingEvent` through bookings of the profile. Survivor plus `mergedProfileIds`: the log must follow a merge.

**Names are resolved when read, never stored** (ADR-0063): a customer shows as their current name; after anonymisation as "Anonymizovaný profil" with no change to the log. A renamed sport shows its current name (XC-26: renaming changes only a label). A hard-deleted draft or note has no label: "Smazaný záznam". The actor: `shortStaffName`; null → "Smazaný účet" for an account gone or anchored, "Podpora BookTheSport" for `platform_admin`, "Systém" for `system`, "Zákazník" for `customer`, "Import" for `import`.

**The screen is not itself a logged view** (architect's call 2): it shows a name and nothing else about a customer, and ADR-0061 already records that staff search and lists are not logged. Rows open the changed object, where the opening is logged as usual.

**Old and new values** come from `AuditLogEntry` as stored. A pure `flattenChanges(old, new)` (`src/audit/log/audit-changes.ts`) walks nested values and yields leaf diffs with their path (so a price cell reads `priceMinor: 30000 → 35000`, not a JSON blob), capped at 10 with a `more` count. `kind` is `money` for `*Minor`, `date`, `boolean` or `text`. Customer entities only ever hold ids and field names (ADR-0063), so a contact edit reads "Změněno: telefon".

**The copy (CSV)** is a technical file for an auditor (architect's call 3): time, actor name, `action` token, `objectType`, `objectId`, `customerNumber`, changes as `field: from → to`. **No customer names**, so a log download is not a customer-data export (XC-14), and it is not translated. `POST` with the same filters, at most 50 000 rows; one `AuditLogExport` entry `{ from, to, category, rowCount }`.

**Copy is gender-neutral:** the drawn "Zobrazila kartu zákazníka", "Přesunula rezervaci", "Změnil ceník" become nouns: "Zobrazení karty zákazníka", "Přesun rezervace", "Změna ceníku" (D1).

### 2.3 ADM-2: staff writes in the log
`AuditedEntity` gains `StaffMember`. Written in the same database step as the change, in `StaffService`:
- Invite or reactivate: created / changed, `{ role, canRefund, canExport }`.
- `PATCH`: changed fields among `role`, `canRefund`, `canExport`, `deactivated`.
- Resend: `{ invitationResent: true }`; reset: `{ twoFactorReset: true }`.
- **Never an e-mail or a name** (ADR-0063 extended to staff, ADR draft A): a staff member is a person too, and the row outlives them.

The steps run in `TenantDb.run` without a request transaction, where `AuditService.record` works unchanged as long as the actor is staff. The platform's first-admin invitation has no staff actor: it uses `recordAs(tx, centreId, change, 'platform_admin', accountId)` (GDPR §5.1's method gains the optional account), so a centre sees that the platform created its admin.

### 2.4 Lost authenticator (architect's call 4)
`POST /staff/:staffMemberId/two-factor-reset`, centre admin.
1. Refused: own membership (409 `OWN_ACCESS_CHANGE`; an admin with their phone manages their own OTP in the setup flow, one without cannot call this), deactivated (404), not activated (409 `STAFF_NOT_ACTIVATED`: use "Poslat znovu"), a platform admin's account (409 `STAFF_TWO_FACTOR_RESET_REFUSED`, checked through effective roles).
2. The same one-a-minute slot as the invitation (`invitationSentAt` claim, released on failure; 429 `RATE_LIMITED`).
3. In Keycloak, outside any transaction: delete every `otp` credential, sign out the user's sessions (`POST /users/{id}/logout`: a lost phone may be a stolen one), send the setup e-mail with `CONFIGURE_TOTP`.
4. Audit entry in its own step, after Keycloak succeeded. A Keycloak failure → 503 `IDENTITY_UNAVAILABLE`, nothing audited.

**It is one identity:** a reset affects the person's sign-in at every centre where they are staff. The dialog says so. Risk accepted: a centre admin can reset a colleague's OTP, but gains no access, because the link goes to that person's e-mail and the password is unchanged.

**A sole admin who lost the phone** cannot call this. `POST /platform/centres/:centreId/admin-two-factor-reset` `{ email }` (`Access.platformAdmin()`), the same `StaffService.resetTwoFactorAt(centreId, staffMemberId, sender)`, with the member found by e-mail among active centre admins (`AdminInvitationDto`'s shape). The console has a row action next to the existing invitation. Identity is verified by the operator outside the system (phone); the console's dialog says this is the operator's check.

The setup e-mail is Keycloak's own, as for invitations, so this does not depend on the notifications card and the copy may promise it.

### 2.5 ADM-4 (P2): specified, not scheduled (architect's call 5)
**Not built now, because nothing reads it:** a "Firma a platby" screen saying "údaje na dokladech" before any document prints would promise what the system does not do. The tasks (P2-T1–P2-T3, §11) run as the first phase of the Payments card, whose design may refine them. Their shape is fixed here so Payments does not redesign this card:

- **`CentreCompany`** (ERD, one per centre): `legalName`, `ico`, `dic?`, `addressLines`, `vatPayer`. Adds `addressLines` to the approved block (mock "Sídlo"). Per-field autosave replaces the drawn "Uložit změny" (owner's rule). VAT rates stay chosen per price list (ADR-0046); the drawn rate selects are read-only text from the curated list. Currency is read-only (ADR-0046).
- **`NumberSeries`** (ERD): one per kind; `pattern`, `year`, `startNumber`, `nextNumber` that only goes up (409 otherwise), so a series can continue the old system's last number (XC-27). Importable. The next number is taken under a row lock in the document's transaction, by Payments.
- **`PaymentGatewayAccount`** (ERD): `provider` (Comgate first), `merchantId`, `secretCiphertext` (AES-256-GCM), `keyRef`, `testMode`, `archivedAt`. `PUT /payment-gateway` is write-only: a replacement archives the old row. `GET` answers the masked id, mode and change date, **never the secret or its ciphertext**. The key comes from the secret store (XC-18), with a keyring by `keyRef`. Audit: `{ merchantIdMasked, testMode }`.
- **Routes:** `GET`, `PATCH /company`; `GET`, `PATCH /number-series/:kind`; `GET`, `PUT /payment-gateway`, all centre admin, no `{ support: true }`; a new navigation entry "Firma a platby".
- **Import (XC-27):** company and series are canonical-format entities; gateway credentials are never imported.
- **Open:** VAT (spec §11 item 9), the secret store (item 4).

## 3. Schema delta and ERD delta

### 3.1 Prisma (P1)
Indexes only, no model or enum change:
- `AuditLogEntry`: `@@index([centreId, createdAt])`, `@@index([centreId, actorAccountId, createdAt])`.
- `BookingEvent`: `@@index([centreId, createdAt])`, `@@index([centreId, actorAccountId, createdAt])`.
- `PersonalDataAccess`: `@@index([centreId, createdAt])`.

### 3.2 Migration and RLS
`*_audit_log_read` (generated). No hand-SQL; tables keep forced RLS and their append-only grants. Risk: building indexes on growing append-only tables; a plain `CREATE INDEX` locks writes briefly, and today's volumes are small. No new role and no definer function: the reader runs as `bts_app`, which already has SELECT, in the request's tenant transaction.

**ERD:** no entity, relation or enum changes, so the diagram stands. `Last updated: <date> — centre-administration`. One Choice (renumber at landing): **86. The audit log screen reads three append-only sources through one query, with no fourth table.** Alternative: mirror booking events and views into `AuditLogEntry`. Why: three writers would have to be changed for no new information, and a mirror can drift. **87. Staff entries hold role and permission values, never names or e-mails.** Why: the log is append-only, and a former employee's erasure (Choice 83 in GDPR) must leave nothing behind.

### 3.3 The category map (code, not schema)
`src/audit/log/audit-categories.ts`: `const AUDIT_CATEGORIES: Record<AuditedEntity, AuditCategoryEnum>`, exhaustive, so a new audited entity does not compile without a category.

| Category | Sources |
|---|---|
| `customers` | `CustomerProfile`, `CustomerGroupMembership`, `CustomerNote`, `CustomerDuplicateDismissal`, `CustomerExport`, `CustomerErasure`; every `PersonalDataAccess` kind |
| `bookings` | `BookingEvent` except below |
| `money` | `BookingEvent` kind `fee_waived`, or `details` with `feeMinor` or `refundMinor` > 0; later the ledger's and refunds' entries (XC-11, with amount and reason) |
| `settings` | everything else: `Activity`, `Resource`, `AddOn`, `OpeningSchedule`, `OpeningException`, `ResourceClosure`, `CustomerGroup`, `PriceList`, `CentreSettings`, `CancellationPolicy`, `CentreSite`, `CentrePhoto`, `SupportGrant`, `CheckInKiosk`, `BenefitProvider`, `BenefitCoverage`, `StaffMember`, `AuditLogExport` |

`Centre`, `CentreSnapshot`, `CentreRestore` are platform entries with a null centre and never reach this screen; the map still lists them, as `settings`, for exhaustiveness. Whichever of this card's T1 and GDPR's T1 lands second adds the other's entities here.

## 4. API contract

**Placement:** `src/audit/log/` (`audit-log.controller.ts`, `audit-log.service.ts`, `audit-log.repository.ts`, `audit-log.dto.ts`, `audit-log.enum.ts`, `audit-log.mapper.ts`, `audit-categories.ts`, `audit-changes.ts`, `audit-log-csv.ts`), in a new `AuditLogModule`; `AuditModule` stays the write side that every domain imports. Tag `AUDIT_LOG_TAG = 'audit-log'`.

**Access:** explicit on every route; no `@Public()`; no `{ support: true }`; `Cache-Control: no-store`. Suspended → 503.

| Verb + route | Access | Body / query | Response |
|---|---|---|---|
| `GET /audit-log` | centre_admin | `AuditLogQueryDto` | 200 `Paginator<AuditLogRowDto>` |
| `GET /audit-log/actors` | centre_admin | — | 200 `AuditLogActorDto[]` |
| `POST /audit-log/export` | centre_admin | `AuditLogFilterDto` | 200 `text/csv` attachment |
| `POST /staff/:staffMemberId/two-factor-reset` | centre_admin | — | 204 |
| `POST /platform/centres/:centreId/admin-two-factor-reset` | platform_admin | `AdminInvitationDto` | 204 |

**DTOs** (whitelisted, `forbidNonWhitelisted`):
- **`AuditLogFilterDto`** `{ from?: local date, to?: local date, category?: AuditCategoryEnum, actorAccountId?: uuid, customerId?: uuid }`. Window > 92 days or `from` after `to` → 400 `VALIDATION_FAILED`. Foreign `customerId` → 404. `AuditLogQueryDto extends PaginatedQuery` + the filter; `pageSize` default 50, at most 100.
- **`AuditLogRowDto`** `{ id: string ('audit:12' | 'event:34' | 'view:56'), at: Date, category: AuditCategoryEnum, action: AuditActionEnum, actor: { kind: ActorKindEnum, name: string | null }, object: { type: AuditObjectEnum, id: string, label: string | null, customerId: string | null }, changes: AuditChangeDto[], moreChanges: int }`.
- **`AuditChangeDto`** `{ field: string, kind: 'text' | 'money' | 'date' | 'boolean', from: string | null, to: string | null }`.
- **`AuditActionEnum`** one value per `<AuditedEntity>.<created|changed|deleted>`, `Booking.<created|moved|cancelled|no_show|checked_in|completed|fee_waived|limit_lifted|hold_released|…>`, `View.<card_view|hover_view|booking_view|support_view|export|document_download>`; a spec keeps it complete against the code and against the cs + en keys.
- **`AuditObjectEnum`** names the route the web opens: `customer`, `booking`, `price_list`, `activity`, `staff`, `other` (no link).
- **`AuditLogActorDto`** `{ accountId, name: string | null, deactivated: boolean }`: every membership of the centre, deactivated and anchored ones too, sorted by name.

**New `ErrorCode` values:** `STAFF_NOT_ACTIVATED`, `STAFF_TWO_FACTOR_RESET_REFUSED`. Reused: `OWN_ACCESS_CHANGE`, `RATE_LIMITED`, `IDENTITY_UNAVAILABLE`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_FAILED`.

**Mapper:** `AuditLogMapper.toRow(row, extra: { actors, customers, bookings, labels })`; no database in the mapper. **Client impact:** web `npm run generate-api`; mobile regenerates in `verify`.

**Query budget:** the union, its count, and a fixed set of label reads per entity type present on the page (at most 12). p95 ≤ 300 ms for a 30-day window at 1 000 000 rows in the centre, measured on real PostgreSQL in T2 (`api/test/pg/audit-log-performance.e2e-spec.ts`).

## 5. Business rules per service

### 5.1 `AuditLogRepository` (T2)
```ts
page(tx, filter: ResolvedFilter, page: { limit: number; offset: number }): Promise<{ rows: RawLogRow[]; total: number }>
all(tx, filter: ResolvedFilter, cap: number): Promise<RawLogRow[]>
```
Static SQL with data parameters only, `centre_id = app_current_centre_id()` on every branch as well as RLS. `ResolvedFilter` holds UTC bounds and the profile ids (filter + `mergedProfileIds`). Each branch of the union is skipped by a parameter test for a category or filter it cannot match.

### 5.2 Every change declares its log (T1; the "audit on every change" guard)
`test/audit/audit-coverage.e2e-spec.ts`, on the route inventory (`route-inventory.utils.ts`): every staff-accessible non-GET route (and search-style POST reads) must appear in `AUDITED_WRITES`, a table in the spec: route → `audit` | `booking_event` | `read` | `none: <reason>`. A new route without a decision fails the suite. **Gaps closed in T1:** `POST /customers/walk-in` audits `CustomerProfile` `{ customerProfileId, source: 'walk_in' }`; duplicate dismissal audits `CustomerDuplicateDismissal` with the two ids. The membership entries gain `customerProfileId`.

### 5.3 `StaffService` (T1, T3)
§2.3 and §2.4. `resetTwoFactorAt` keeps `@ManualTenantTransaction()` discipline: no Keycloak call inside a step. `KeycloakAdminService` gains `logoutUser(userId)`. The reset reuses `deleteCredential`, `sendSetupEmail` and the composite-roles read.

## 6. Concurrency, tenancy and audit
- **RLS:** forced on all three sources; `bts_app` in the request's tenant transaction. A foreign `customerId`, `actorAccountId` or `staffMemberId` → 404 or an empty result, never another centre's rows (XC-3). An actor id of another centre's staff matches nothing, so it answers an empty page.
- **Append-only:** the reader never writes except `AuditLogExport`. A row inserted between the page and the count shifts the offset by one: acceptable on an admin log; "Načíst další" may repeat a row, and the client de-duplicates by `id`.
- **No personal data in logs** (NFR-11): the actor and customer ids in a query string are ids; the CSV holds customer numbers, and `logging-pii.e2e-spec.ts` covers it.
- **Reset races:** the claim is one-a-minute; two admins both pressing it send one mail.

## 7. Seams
- **GDPR:** `CustomerExport`, `CustomerErasure` are in the map; anonymised customers read as the label with no change; `recordAs` is shared; anchored accounts appear in the actors list as "Smazaný účet".
- **Payments and credit:** a refund's entry (who, when, how much, why, XC-11) is `money` with amount and reason in `newValues` (a reason is free text: staff are asked not to name people there, and the log is admin-only). `AuditActionEnum` and the map grow with them.
- **Notifications:** nothing here sends mail through the outbox.
- **Import (XC-27):** imported rows carry `actor_kind = import` and read as "Import". Audit history from a source system is not imported.
- **Support (XC-20):** no support route reads this. A `support_view` row shows under "Podpora BookTheSport" with its grant, which is how a centre sees what support looked at.

## 8. Dependency-cruiser rules (`api/.dependency-cruiser.cjs`, T2)

| Rule | From | To (forbidden) |
|---|---|---|
| `audit-log-read-side-private` (new) | `^src/(?!audit/log/\|app\.module\.ts$)` | `^src/audit/log/(?!audit-log\.module\.ts$)` |
| `audit-log-pure-helpers` (new) | `^src/audit/log/(audit-changes\|audit-categories\|audit-log-csv)\.ts$` | `^(generated\|node_modules/@nestjs\|node_modules/@prisma)` |

`audit-categories.ts` imports only the `AuditedEntity` type. `keycloak-admin-only-from-staff` is unchanged: the reset lives in `src/staff/`.

## 9. Seed (`api/prisma/seed/audit-log.seed.ts`, last in `index.ts`; T4)
Idempotent: fixed rows deleted and re-inserted by the owner role (the seed's connection has the rights `bts_app` lacks), instants relative to the run.

**jih staff:** the existing admin, reception and reception-refund, plus "Jakub Bývalý" (reception, deactivated, activated earlier) and one more reception to reach the card's 3 reception.

**jih log, 40 rows over 7 days** from these real shapes:
- `PriceList.changed` with a price cell 30000 → 35000 and the activity's list as the object.
- A `fee_waived` booking event and a no-show with a fee (`money`). **No refund row: v1 has no refund.**
- `card_view`, `hover_view`, `support_view`.
- `StaffMember.changed` `{ role: reception → centre_admin }` and `{ canExport: false → true }`.
- `CustomerProfile.changed` with field names only.
- A `CustomerExport` row once GDPR's T3 is on `main`; a `CentreSettings.changed`; rows by Jakub Bývalý.

The card's company and payment-method lines move to ADM-4 and Payments.

## 10. Web (strict)

**Route:** `ADMIN_AUDIT_LOG_ROUTE = '/admin/audit-log'`, centre admin; "Audit log" in `StaffLayout` after "Přístup podpory".

**`screen-admin-audit-log`** → `web/src/features/audit-log/`:
- `AuditLogView.tsx`: the title, the caption "Záznamy nelze upravit ani smazat", "Stáhnout" (`downloadFile`, POST form), the category control "Vše · Rezervace · Peníze · Zákazníci · Nastavení" (a short fixed set, as drawn), no KPI tiles.
- `AuditLogFilters.tsx`: date range (`DatePicker` per `screen-component-date-picker`), "Personál" `AppSelect`, customer `CustomerSearchField` in `mode: 'pick'`.
- `AuditLogTable.tsx`: Čas · Personál · Akce · Objekt; the changes as a sub-line (`formatMoney`, "Změněno: telefon", "a další 3"); phone: rows as cards. "Načíst další" and "7 z 248 záznamů".
- `auditLog.routes.ts`: `object.type` → the route; `other` no link. Rows open the changed object as drawn; a customer object opens the card, which logs its own view.
- All values come from the server; the client computes no category.

**`screen-admin-staff`** → `web/src/features/staff/`: `StaffRowMenu.tsx` gains "Obnovit dvoufázové přihlášení", with `ResetTwoFactorDialog.tsx`: "Zruší se současný ověřovací kód a všechna přihlášení. Na e-mail přijde odkaz pro nové nastavení. Platí to ve všech centrech." Hidden on the own row, on a deactivated one and before activation.

**`screen-platform-centres`:** `CentreRowMenu.tsx` gains the reset with the e-mail field and the caption that the operator verifies identity first.

**i18n:** `auditLog.*` (one key per `AuditActionEnum` value, field labels with a humanised fallback for an unknown field), `staff.resetTwoFactor.*`, `errors.<CODE>` in cs and en. **Checklist (strict):** tokens only; `--mui-*` asserted on the category control and a row's amount; ≥ 44 px on filters and rows; skeleton after 300 ms.

### 10.1 Deviations from the mockups (each gets its strict-mode line in the running notes)
- **D1** Actions read as nouns, not gendered verbs (owner's rule).
- **D2** Refund rows are not shown: there are none before Payments. "Peníze" holds fees and waivers, and its empty state does not imply online payment.
- **D3** Filters above the table are not fully drawn (only the chips); they satisfy ADM-5's "searchable": G-A1 draws them.
- **D4** A deactivated staff member's row and "Smazaný účet" (not drawn).

### 10.2 Gap drawings (the orchestrator draws them with `/generate-mockups` in gap mode before T5, T6)
- **G-A1** Audit log: the filter row (date range, "Personál" dropdown open, customer picker with a choice), loading skeleton, empty result with "Zrušit filtry", failed load, an active filter's count, a row with several changes and "a další 3", a row with "Změněno: telefon", a support row, "Smazaný záznam", phone layout, the window-too-long message.
- **G-A2** Staff row menu with the reset; the dialog, its failed and rate-limited states; the toast. Platform console's row action and dialog.

## 11. Tasks

**P1.** At most 3 in parallel. Phase A: T1. Phase B: T2 ∥ T3. Phase C: T4. **Gap drawings before phase D.** Phase D: T5 ∥ T6. Phase E: QE. Each task appends to the LOCKED plan's `## Implementation notes (running)` and commits from a private index. **Per-task gate:** `npm run ts:check`, `npm run lint:check`, `npm run knip` in the touched workspace plus the touched tests; the full `node scripts/verify.mjs` (and `npm run test:e2e:pg`) at each phase end. **Tokens:** as the calendar design §12 (`tok`, `$ADMIN`, `$REC`, `$SREC`, `J`, `S`), plus `$PLAT` for `test-platform-admin` on `platform.localhost`.

**T1 (api-dev): every change is logged.**
- Files: `src/audit/audit.service.ts` (`StaffMember`, `CustomerDuplicateDismissal`, `recordAs`'s optional account); `src/staff/staff.service.ts`; `src/platform/centres/platform-centres.service.ts` (first admin); `src/customer/walk-in.service.ts`; `src/customer-desk/duplicates/duplicates.service.ts`; `src/pricing/customer-groups/group-memberships.service.ts`.
- Tests: `test/staff/staff-audit.e2e-spec.ts` (invite, reactivate, each patched field, resend, unchanged no entry, **no e-mail or name in any value**, a failed step rolls the entry back); walk-in and dismissal cases; `test/audit/audit-coverage.e2e-spec.ts` (§5.2).
- Evidence (`$J`, `$ADMIN`): `PATCH /staff/<reception> {"canExport":true}` → 200; psql: `select entity_type, old_values, new_values from audit_log_entry order by id desc limit 1` shows `StaffMember`, `false` → `true`, no e-mail; `POST /customers/walk-in` as `$REC` → 201 and an entry with ids only; restore the flag.

**T2 (api-dev; after T1): the log.**
- Files: `api/prisma/schema.prisma` + `*_audit_log_read`; `docs/erd.md` (`Last updated`, Choices); `src/audit/log/*` (§4); `src/app.module.ts`; `src/common/dto/error.dto.ts` where needed; `api/.dependency-cruiser.cjs` (§8).
- Interfaces: §5.1; `flattenChanges(old, new, cap)`; `toAuditCsv(rows)`.
- Tests: `test/audit/audit-log.e2e-spec.ts`: each source and category; each filter and their combinations; window bounds in centre time across DST and midnight; merged customer found through the survivor; anonymised label (after GDPR T2; a local fixture until then); deleted object; deactivated and missing actor; a customer's own booking event absent; a list export's per-profile rows absent and its summary present, and the rows present under a customer filter; paging and total; `test/audit/audit-changes.e2e-spec.ts` (pure: nesting, cap, money); CSV injection, BOM, no customer name, `AuditLogExport` written; a complete `AuditActionEnum`; `api/test/pg/audit-log-performance.e2e-spec.ts`; `logging-pii`.
- Evidence (`$J`, `$ADMIN`, after T4): `GET /audit-log` → `total` 40+, the price row with `from 30000`, `to 35000`; `?category=money` → fees only; `?actorAccountId=<jakub>` → his rows; `?customerId=<eva>` → her views and bookings; `?from=2020-01-01&to=2020-12-31` → 400; `POST /audit-log/export` → CSV, `grep -c <customer name>` → 0; psql: one `AuditLogExport`; as `$REC` → 403; `$SREC` with a jih host → 404.

**T3 (api-dev; after T1): lost authenticator.**
- Files: `src/apis/keycloak-admin/keycloak-admin.service.ts`; `src/staff/{staff.service.ts, staff.controller.ts, config.ts}`; `src/platform/centres/{platform-centres.controller.ts, platform-centres.service.ts, config.ts}`; `test/mocks/keycloak*`; `src/common/dto/error.dto.ts`.
- Tests: `test/staff/two-factor-reset.e2e-spec.ts`: order of the Keycloak calls asserted by MSW (delete OTP, logout, e-mail); each refusal; one-a-minute; failure releases the slot; the audit entry only after success; platform path with a right and a wrong e-mail; `Access` per §11.1.
- Evidence (`$J`): `POST /staff/<reception>/two-factor-reset` as `$ADMIN` → 204; Keycloak admin `GET /users/<id>/credentials` shows no `otp`; Mailpit holds the setup mail; sign in as `test-reception` → the OTP setup; own row → 409 `OWN_ACCESS_CHANGE`; a second press within a minute → 429; restore the OTP secret from the realm's dev value (`.wiki/dev-environment.md`), or run on a dedicated invited user so `test-reception` stays usable. `POST …/platform/…/admin-two-factor-reset` as `$PLAT` → 204.

**T4 (api-dev; after T2): seed.** Files: `api/prisma/seed/{audit-log.seed.ts, index.ts, people.ids.ts, identities.seed.ts}`, `api/test/tenancy/tenancy-invariants.e2e-spec.ts` if identities change. Accept: seed twice → identical counts. Evidence: psql per §9.

**T5 (web-dev; after T2, T4, G-A1): the screen.** Files: §10 `features/audit-log/*`, `app/routes.ts`, `app/router.tsx`, `StaffLayout.tsx`, `utils/downloadFile.ts`, i18n, `docs/testing-guide.md` ("Audit log"), tests (filters; empty, loading and failed; no hardcoded action text; a key for every action, driven by the generated enum). Evidence (agent-browser, test-centre-admin + TOTP): the price row reads "Změna ceníku", 300 Kč → 350 Kč; "Peníze" filters; "Personál" dropdown picks Jakub; the customer picker narrows; a row opens the customer card; the CSV downloads; reception has no entry and the route redirects; `--mui-*` on the category control; 375 px.

**T6 (web-dev; after T3, G-A2): reset actions.** Files: `features/staff/{StaffRowMenu.tsx, ResetTwoFactorDialog.tsx}`, `features/platform-centres/CentreRowMenu.tsx`, i18n, tests. Evidence (agent-browser): as test-centre-admin on a dedicated user: the dialog, confirm, toast; the rows that must not show it; the row in the audit log.

**QE (phase end, quality-engineer):** `npm run test:e2e`, `npm run test:e2e:pg`, `node scripts/verify.mjs`, then the real stack per the doctrine. Authors and commits `e2e/web/specs/centre-administration.spec.ts`; reruns the seed in `afterAll`. Flows: ADM-5 (a real card open, a real price change, a role change, each appearing with who, when and values; filters; CSV); ADM-1 (every navigation entry opens, reception sees none); the reset end to end on a dedicated user; XC-3 (a foreign customer id 404, another centre's rows absent); the 8-item checklist at 375, 768, 1024 and 1440 px. Device handoff: none.

### 11.1 Security test plan
- **Staff routes** (`expectStaffProtected`, `/audit-log*`, `/staff/:id/two-factor-reset`): no token 401; a customer token → the unknown-route 404; foreign-centre staff → 404; no `otp` → 403 `TWO_FACTOR_REQUIRED`; reception, **with Refund and Export too**, → 403.
- **Support** (`expectSupportProtected`): an active grant → 404; `SUPPORT_ROUTES` pinned.
- **Platform route:** a centre admin → the unknown-route 404 on the platform host rule; platform admin without 2FA → 403; on a centre host → 404.
- **XC-3** (`expectForeignCentre404`): `customerId`, `staffMemberId`; rows of `sever` never appear in `jih`'s log, including a shared actor's.
- **Whitelist 400s:** unknown query and body fields; `category=foo`; a bad date; a window above 92 days.
- **Read-only:** no PUT, PATCH or DELETE exists under `/audit-log`; `bts_app` cannot update or delete the sources (existing invariants).
- **CSV:** formula injection through a centre-entered name; `no-store`.
- **Reset boundary:** the reset never reaches a platform admin.

**P2 (with Payments; not started by this card).**
- **P2-T1 (api-dev):** `CentreCompany`, `NumberSeries`, `/company`, `/number-series`; schema, ERD, audit, import fields. Evidence: autosaved field via `PATCH` as `$ADMIN`, psql audit row; a lower `nextNumber` → 409.
- **P2-T2 (api-dev):** `PaymentGatewayAccount`, encryption with `keyRef`, `/payment-gateway`. Evidence: `PUT` then `GET` shows only the mask; psql: ciphertext, no plain secret; a log scan.
- **P2-T3 (web-dev):** `screen-admin-company-payments` with autosave and its gap states. Evidence: agent-browser per the screen; copy true for what Payments has shipped.

## 12. Review focus
- The reader is read-only but for its one export entry; its SQL is static with parameters; every branch filters the centre.
- Categories are exhaustive by type; the coverage spec lists every staff mutation.
- No name or e-mail in new audit values; no customer name in the CSV.
- `created_at` compared as UTC; day bounds through `local-time.ts`.
- Keycloak is called outside transactions, in the order stated; the audit follows success.
- Copy: neutral nouns; no refund or online-payment promise.

## 13. The cases most likely to bite
1. **Timestamp columns without a zone.** The audit block's `created_at` is `timestamp(3)`, unlike `timestamptz` elsewhere. A day filter written with `AT TIME ZONE` on the wrong side is off by the offset, and tests in UTC pass.
2. **A merged customer's history disappears from the filter.** Rows stay on the duplicate's id (ADR-0060); filter through `mergedProfileIds`.
3. **`BookingEvent`'s customer rows leaking in.** ADM-5 is staff actions. Also, `details` may gain keys: the money test must read the keys it lists, and a new money detail must extend it.
4. **Deep offset on a union.** Fine at 30 days; the mandatory window is the guard. Do not let the client widen it past 92.
5. **Label reads turning into N+1.** One read per entity type on the page, never per row.
6. **Nested values.** A price list's old and new values are whole grids. Rendering them raw breaks the row; `flattenChanges` with a cap is the one place.
7. **The reset on the only person who can use it.** Own row refused; a sole admin goes through the platform path, and otherwise the centre is locked out until support acts.
8. **A person being staff at two centres.** A reset here clears the OTP there. The dialog says so; the audit entry exists only at the centre that did it.
9. **Support's view rows.** They must show, or XC-20's "logged" is invisible to the centre that granted it.
10. **Writing an audit row in a step without an actor.** The platform's first-admin path has no staff actor; `record` fails closed, and it must use `recordAs`.
11. **Test-user OTP in evidence.** A reset on `test-reception` breaks every other agent's sign-in until restored. Use a dedicated invited user.

## 14. Questions for the owner
None. Spec and mockups settle what is built; the calls below are overrulable.

### 14.1 Architect's calls (recorded, overrulable)
1. The log reads three sources; no new table.
2. Opening the log is not itself a logged view (ADR-0061's reasoning).
3. The CSV is technical and has no customer names. Translated labels and names can come if a centre asks: names would then require the Export permission and per-profile log rows.
4. Reset by the centre admin and, for a sole admin, by the platform after a check outside the system.
5. ADM-4 runs with Payments; only its shape is fixed here.
6. "Personál" lists deactivated members too: the log's point is who did it then.

## 15. ADR drafts (draft, number at wiki-sync)
- **ADR-A — Staff audit entries hold no personal values.** Staff invite, role, permission, deactivation, resend and 2FA reset entries carry ids, enums and booleans. Extends ADR-0063 to staff; closes the accounts-sign-in note. *Why:* the log is append-only, and a former employee is a person too.
- **ADR-B — The audit log screen is one read over three append-only sources.** `AuditLogEntry`, staff `BookingEvent`, `PersonalDataAccess`; a mandatory window of at most 92 days; names resolved when read; categories by an exhaustive map; every staff mutation declared in a spec. Implements ADM-5, XC-16, XC-26.
- **ADR-C — Lost authenticator reset.** The centre admin (never on themselves or a platform admin), or the platform for a sole admin, removes OTP credentials, ends sessions and sends Keycloak's setup e-mail. Audited after success. Extends ADR-0017, ADR-0032.

## 16. Open questions

**This card closes:**
- The personal-data log has no reader yet.
- Lost authenticator (accounts-sign-in, platform-administration).
- The accounts-sign-in note on staff audit entries.
- Mockup leftover: the audit-log row "Squash · Zima 2026/27" (the seed draws a real one).

**New:**
- ADM-4 and `Activity.paymentMethods`. Owner: payments.
- An admin's staff-side free text (refund reasons) could name a person in an append-only row. Owner: payments, with GDPR §2.1's rule.
- Long-term size of the three append-only tables; retention of the access log (GDPR §2.7 row 9). Owner: hosting and owner.
- A centre wanting a translated or named CSV. Owner: design, when asked.

**Unchanged:** VAT (spec §11), hosting and the secret store.

## Card update for `/wiki-sync`

- **Status:** Discovery → In progress when `/team-lead` locks the plan; link the LOCKED plan doc. ADM-4 stays Planned for P2.
- **Mockup anchors:** unchanged; add G-A1, G-A2 once drawn.
- **API surface:** replace the indicative list with §4; `/admin/*` prefixes are dropped as everywhere else; company and gateway routes per §2.5.
- **ADRs affecting this feature:** the drafts A–C once landed, plus ADR-0006, ADR-0016, ADR-0017, ADR-0028, ADR-0060, ADR-0061, ADR-0062, ADR-0063.
- **Binding invariants:**
  - Staff entries hold no names or e-mails.
  - Every staff mutation is declared in `audit-coverage.e2e-spec.ts`.
  - The log has no write route besides its own export entry; the window is mandatory.
  - Gateway secrets are never returned (ADM-4).
- **Seed lines:** as §9; company, series and payment-method lines move to P2.
- **Deviations D1–D4 and gap drawings G-A1, G-A2:** as §10.
- **Notes:** the accounts-sign-in note is closed by T1.
