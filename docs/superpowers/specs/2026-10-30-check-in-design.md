# Check-in — design (2026-10-30)

Card: `.wiki/features/check-in.md`. Effective fidelity: **strict** (card `inherit`, CLAUDE.md `VISUAL_FIDELITY: strict`). ERD: `docs/erd.md` (Approved 2026-10-29), diagrams 1 and 3. Earlier designs this one builds on and never redesigns: `docs/superpowers/specs/2026-10-30-customer-booking-design.md` (statuses, `effectiveStatus`, `qrToken`, the rules screen, `SETTLEMENT`, and its §18 multi-court amendment: one order with N bookings, one QR per court, `settledByBooking`; cited as "booking §n"), `2026-10-30-customers-design.md` (the picker, `CustomerProfileLock`, `PersonalDataAccess`, `GroupMembershipsService`, the "Ověřit studenta" dialog, `cardActions.ts`, merge steps; "customers §n") and `2026-10-30-reception-calendar-design.md` (no-show, `BookingTouch`, `booking_view`, `ReceptionBookingDto`, `bookingActions.ts`, `hoverRows.ts`, the binding note of its §7.4; "calendar §n"). Every call below was made by the architect without the owner and is recorded as a decision (§14.1); the one question that needs the owner is in §14.

**Dependency.** This card starts after customer-booking T4, T5 and T3b (rules service, cancellation, my bookings, multi-court orders and `settledByBooking`), customers T1, T3, T6 and T9 (`DataAccessKind`, `PersonalDataAccessService`, `CustomerProfileLock`, `customer-bookings.reader.ts`, the booking merge step, `cardActions.ts`, `VerifyDialog.tsx`) and reception-calendar T1, T4, T6 and T10 (`booking_view`, `BOOKING_CHANGED`, `ReceptionBookingDto`, `BookingFeesService`, `staff-fee-preview.ts`, `bookingActions.ts`, `hoverRows.ts`) are on `main`. Every file of theirs cited here is marked "(booking)", "(customers)" or "(calendar)" where it does not exist on `main` yet.

## 1. Intent, goals, non-goals

**Intent.** Reception points a tablet or phone at a customer's code and, in one tap, records that they came, seeing only what needs doing at the desk (money owed, a student card to re-check). A centre that does not want to confirm every customer confirms only those who need the desk, and every other booking closes by itself when it ends. A centre that wants attendance for everyone gets it, optionally from a tablet at the entrance where customers scan their own code with no reception work.

**In scope**
- **CHK-0** the per-centre mode (`when_needed` default, `off`, `everyone`) and self check-in, on the check-in card of `screen-admin-booking-rules` (booking D5 is lifted).
- **CHK-0** completion: a booking that ended and needs nothing becomes `completed` by itself, written by a cron sweep. The mode decides what "needs nothing" means (§2.4).
- **CHK-1** is already built by customer-booking (`MyBookingDto.qrToken`, one QR per court, booking §18.6). This card only resolves the code. No new customer route.
- **CHK-2** the reception scanner screen `screen-reception-check-in`: camera QR scan in the browser, the result with what needs the desk, one "Odbavit" action, and the arrivals list.
- **CHK-3** check-in without a code: from the scanner screen's search, the calendar's booking panel and hover card, and the customer card.
- **STU-1 (desk side)** a valid desk-verified document group (students) shows "no card needed"; an expired or unverified one is a desk reason with "Ověřit studenta" (customers' grant path) and "Už není student" (customers' revoke path).
- **XC-25** one `Attendance` row per participant per booking and day; ready for several participants and several days.
- **BKG-10** `checked_in` and `completed` written with who and when (`BookingEvent`); undo of a mistaken check-in on the same day.
- **BKG-9 / calendar §7.4** a no-show stays possible after the end: from `completed` too (§2.5).
- Self check-in: a staff-paired entrance tablet (`CheckInKiosk`), the kiosk route and screen.
- Screens: `screen-reception-check-in`, the check-in card of `screen-admin-booking-rules`, plus the gap drawings of §11.2.

**Out of scope (owner card)**
- Taking the payment ("Přijmout" on the unpaid line) [payments]. v1 shows the amount and checks in anyway (calendar Q1).
- MultiSport: "Ověřit 2× MultiSport", the card stepper, "N cards used", the remainder (BEN-3, BEN-4) [benefit-cards]. The reason kind `verify_benefit` and the reason-source port are the seam (§7.1).
- Student card type, card number, the expiry e-mail, the customer's own status view (STU-1 details, STU-2) [student-status].
- Turnstiles and doors (CHK-4, P6). Attendance reports and statistics [centre-administration, when asked].
- Sending any e-mail [notifications]. Check-in writes no outbox row. The confirmation e-mail's QR is notifications' (booking §18.6).
- Re-pricing a booking when a student is re-verified at the desk (owner question Q1; v1: the confirmed price stands, PRC-7).
- Mobile screens (the client regenerates in `verify`).

## 2. Domain model

### 2.1 Statuses (BKG-10; extends booking §2.1)
```
confirmed_unpaid | confirmed_paid ──check-in──▶ checked_in        (desk or kiosk; undo the same day → back)
confirmed_unpaid | confirmed_paid ──ended, needs nothing──▶ completed   (system, the sweep)
confirmed_* | completed ──reception, from the start on──▶ no_show (calendar §2.5, widened here)
```
- **`checked_in` is final.** It is never turned into `completed` at the end: "checked in" is the stronger fact (someone saw them). Readers that mean "played" treat both alike.
- **`completed` means "ended, nobody had to confirm".** Only the sweep writes it (actor `system`). It is a presumption, so reception may still mark a no-show afterwards (§2.5).
- A booking that **needed** the desk and was not checked in stays `confirmed_*` after its end. It is closed by a late check-in, a no-show, or (payments, benefit-cards) by `BookingCompletionService.completeIfDone` once its reasons are cleared (§7.3). Nothing becomes a no-show automatically (architect's call 6).
- Each court of a multi-court order is its own booking with its own status, QR and attendance (booking §18.6, ADR-H). Check-in offers the order's sibling courts in the same action (§2.3).

### 2.2 Desk reasons (CHK-0, CHK-2)
One evaluation, `CheckInReasonsService.evaluate(tx, bookings, now)`, used by the lookup, the arrivals list, the kiosk and the sweep, so the screen, the tablet and the completion rule never disagree. It runs the **reason sources** of `CHECK_IN_REASON_SOURCES` (§7.1) and returns, per booking, `reasons` (need the desk) and `confirmations` (shown, need nothing).

| Kind | Source | When | Shown as |
|---|---|---|---|
| `unpaid` | payment | the booking's own outstanding > 0: Σ its `TOTAL_LINE_KINDS` lines (calendar §7.1) − `SETTLEMENT.settledByBooking` (booking §18.5) | "Nezaplaceno 320 Kč" |
| `debt` | payment | the booker owes past-due money elsewhere: `SETTLEMENT.otherDebtMany` (§7.2) > 0 | "Dluh 150 Kč" |
| `document_expired` | document | no membership valid on the booking's date in a desk-verified **document** group (`joinRule desk_verified`, `validityKind document`, not archived), and the latest non-revoked one ended within the 365 days before that date | "Studenti: platnost skončila 30. 9. 2026" |
| `document_unverified` | document | a membership valid on the booking's date in such a group with `source customer_claimed` | "Studenti: neověřeno" |
| `verify_benefit` | (benefit-cards) | reserved; never produced in v1 | — |

Confirmation `document_valid`: a membership valid on the booking's date in such a group, any other source → "Studenti: platné do 31. 12. 2026 · Ověřeno, kartu není třeba ukazovat" (STU-1).

- **Document groups are generic** (architect's call 3). The rule follows the group's join and validity rules, not a "student" flag, so a desk-verified senior group with document validity behaves the same. Copy names the group.
- **The 365-day bound** stops a long-graduated student from being flagged forever. "Už není student" revokes the expired row (customers' revoke path), which clears the reason at once.
- **`document_unverified` has no producer in v1.** No path writes `customer_claimed` today. The rule exists because CHK-0 names it and the enum value exists; the e2e proves it with a fixture row.
- **Imported memberships count as verified** (the old system verified them, XC-27).
- **`needsCheckIn`** = `everyone` → true; `when_needed` → `reasons.length > 0`; `off` → false.

### 2.3 Check-in (CHK-2, CHK-3)
- **Allowed** (`check-in-rules.ts`, pure) when the mode is not `off`, the stored status is `confirmed_unpaid` or `confirmed_paid`, the origin is not `imported_history`, and `now ≥ startsAt − 60 min` (`CHECK_IN_OPENS_BEFORE_MINUTES`). There is **no upper bound**: a forgotten check-in can be recorded after the end, as calendar call 9 allows a late no-show. Refusal reasons: `off`, `too_early` (with `opensAt`), `already_checked_in`, `completed`, `not_active` (held, expired, cancelled, no-show, imported history).
- **Reasons never block a desk check-in.** "Odbavit" checks in even with something unpaid (mockup caption). The reasons stay on the result.
- **Siblings.** The view lists the order's other bookings that start at the same time (one multi-court selection, booking §18.1). Each one that is allowed is offered pre-ticked ("Odbavit i Kurt 4"). The action checks in the scanned booking and the ticked siblings in one transaction, each with its own version check, event and attendance (architect's call 4).
- **Writes per booking:** `CustomerProfileLock.share(tx, bookerProfileId)` (customers §6.1) before reading the participants, so attendance never lands on a person being merged away. Then the status `checked_in`, version-checked (`where id, version = expectedVersion`; P2025 → 409 `BOOKING_CHANGED [version]`, never the global 404). One `Attendance` per `BookingParticipant` (v1: the booker's self person): `day` = the booking's centre-local date, `method` = `desk_scan` (via QR) | `desk_manual` | `self_service`, `staffId` = the actor's membership (desk), `kioskId` (kiosk), `checkedInAt = now`. One event `status_changed` (`fromStatus` → `checked_in`, actor `staff` or, at the kiosk, `customer` with `actorAccountId` null; `details { method, reasons: kind[], kioskId? }`).
- The booking row changes, so the calendar's change stamp follows without `BookingTouch` (calendar §2.7).
- **Personal-data view.** Opening a check-in view (lookup by QR or by id) writes `booking_view` through `PersonalDataAccessService.recordView` (calendar §2.8), coalesced per 5 minutes. The arrivals list shows names only, as the calendar grid does, and is not logged.

### 2.4 Completion (CHK-0)
- **Sweep** `BookingCompleteTask` every 5 minutes (ADR-F pattern of booking: `src/booking/cron/`, its own root module). Per centre that is not suspended, read the **current** mode (XC-26: a mode change applies to bookings ending after it). `everyone` → nothing. Otherwise, in batches of 200 by `(endsAt, id)` with a keyset cursor (rows that stay open are not fetched again): bookings with stored status `confirmed_*`, `origin <> imported_history`, `deletedAt` null, `endsAt ∈ (now − 48 h, now]`.
- `off` → every candidate completes. `when_needed` → a candidate completes when `CheckInReasonsService` finds no reason at `now`.
- **Write:** status `completed`, `version + 1`, `where { id, version, status in confirmed }` (a lost race is skipped silently; check-in and no-show win). Event `status_changed` (actor `system`, `details { reason: 'ended', mode }`). No outbox row, no settlement hook: completion moves no money.
- **48 h lookback** bounds the sweep (architect's call 5). A booking still open after that stays open until reception acts, or until a card that clears its reason calls `completeIfDone` (§7.3).
- `completeIfDone(tx, bookingIds, now)` applies the same rule to the given ended bookings (any age), for payments and benefit-cards.

### 2.5 No-show after the end (closes the calendar §7.4 binding note)
`BookingFeesService` (calendar) allows a no-show from stored status `confirmed_unpaid`, `confirmed_paid` **or `completed`**, from the start on, with no upper bound (calendar call 9 unchanged). A `completed` booking was only presumed attended. A `checked_in` booking is not marked no-show; reception undoes the check-in first (§2.6). The fee, refund, debt and strike rules are calendar §2.5's, unchanged.

### 2.6 Undo (architect's call 7)
`POST …/check-in/undo` while the stored status is `checked_in` and `now` is before the end of the booking's centre-local day. It restores the `fromStatus` of the booking's latest `→ checked_in` event, soft-deletes the booking's live `Attendance` rows (`.softDelete()`, ADR-0041), `version + 1`, event `status_changed` (`checked_in` → restored, `details { reason: 'check_in_undone' }`). Refusals: 409 `CHECK_IN_UNDO_NOT_ALLOWED [not_checked_in | day_over]`. Kiosk check-ins are undone the same way by reception.

### 2.7 Self check-in (CHK-0; ADR draft B)
- **Pairing.** A reception (or admin) signed in on the entrance tablet opens "Samoobslužný režim na tomto zařízení" on the check-in screen. The web calls `POST /reception/check-in/kiosks` (staff JWT), stores the returned token in the device's `localStorage`, then signs the staff member out of Keycloak completely (`signoutRedirect`, post-logout redirect `/self-check-in`, already allowed by the realm's `/*` patterns). From then on the tablet holds a kiosk token and no staff session.
- **Kiosk token.** 32 random bytes, base64url, shown once. The server stores only its sha256 (`CheckInKiosk.tokenHash`, unique per centre) and finds the kiosk by the hash under RLS. That is a lookup of a high-entropy value, not a shared-secret comparison, so no `timingSafeEqual` applies. Header `X-Kiosk-Token`, added to the logging interceptor's `SENSITIVE_HEADERS`. Revocable by the centre admin; at most 10 live kiosks per centre.
- **`Access.kiosk()`** (new access kind): `JwtAuthGuard` skips it; `AccessGuard` hashes the header, reads the live kiosk of the resolved centre through `TenantDb.run`, and answers 401 `UNAUTHORIZED` when the header is missing, unknown, revoked or of another centre. It stores the kiosk id in `KioskContextStore`; `ActorContextStore` stays empty. One controller, one route, nothing else accepts the header.
- **`POST /self-check-in { qr }`.** The same rules as the desk, plus: self check-in enabled and mode not `off` (else 409 `SELF_CHECK_IN_OFF`); before the end (else 409 `CHECK_IN_NOT_ALLOWED [ended]`); **no reason at all** (else 409 `SELF_CHECK_IN_NEEDS_DESK`, the tablet says "Zastavte se prosím na recepci" and names nothing). It checks in the scanned booking and every allowed sibling without reasons, reading versions in its own transaction. A race it loses (P2025) re-reads; already checked in answers 200 `already_checked_in`. The answer shows the first name, the activity, the courts and the time only.
- `lastUsedAt` is written at most once a minute (`where lastUsedAt < now − 1 min`).

## 3. Schema delta and ERD delta

### 3.1 Prisma
Every new model is tenant-scoped with the audit block verbatim, `@@unique([centreId, id])`, composite tenant FKs, `onDelete: Restrict`.

| Model / enum | Change |
|---|---|
| `CentreSettings` | `checkInMode CheckInMode @default(when_needed) @map("check_in_mode")`, `selfCheckInEnabled Boolean @default(false) @map("self_check_in_enabled")` |
| `Attendance` → `checkin_attendance` (new) | `id uuid(7)`, `personId`, `bookingId String?`, `staffId String?` (→ `StaffMember`), `kioskId String?` (→ `CheckInKiosk`), `day DateTime @db.Date`, `method CheckInMethod`, `checkedInAt Timestamptz(3)`; indexes `(centreId, bookingId)`, `(centreId, personId, day)`; in `SOFT_DELETE_MODELS` |
| `CheckInKiosk` → `checkin_kiosk` (new) | `id uuid(7)`, `tokenHash String @map("token_hash")`, `createdByStaffId` (→ `StaffMember`), `lastUsedAt Timestamptz(3)?`, `revokedAt Timestamptz(3)?`; `@@unique([centreId, tokenHash])` |
| `Booking` | `@@index([centreId, status, endsAt])` (the sweep and the arrivals list) |
| `CheckInMode` (new) | `when_needed`, `off`, `everyone` (`@@map("check_in_mode")`) |
| `CheckInMethod` (new) | `desk_scan`, `desk_manual`, `self_service` (`@@map("check_in_method")`) |

Back-relations: `Person.attendances`, `Booking.attendances`, `StaffMember.attendances`, `StaffMember.pairedKiosks`, `Centre.attendances`, `Centre.checkInKiosks`, `CheckInKiosk.attendances`. No new `BookingEventKind` or `DataAccessKind` value (`status_changed` and calendar's `booking_view` cover them).

### 3.2 Migration (generated; never edit an applied one)
`*_check_in` (`npm run migrations-generate --name=check_in`; PowerShell: `npx prisma migrate dev --create-only --name check_in`), plus hand-SQL in the same generated migration (the documented exceptions):
- `SELECT app_enable_tenant_rls('checkin_attendance')`, `SELECT app_enable_tenant_rls('checkin_kiosk')` (ADR-0010).
- Partial unique `checkin_attendance_one_live (centre_id, person_id, booking_id, day) WHERE deleted_at IS NULL AND booking_id IS NOT NULL`.
- CHECK `checkin_attendance_actor`: `(method = 'self_service' AND kiosk_id IS NOT NULL AND staff_id IS NULL) OR (method <> 'self_service' AND kiosk_id IS NULL)`. `staff_id` stays nullable for desk methods (seeded history).
- CHECK `checkin_kiosk_token_hash`: `token_hash ~ '^[0-9a-f]{64}$'`.
- CHECK `centre_settings_self_check_in`: `check_in_mode <> 'off' OR NOT self_check_in_enabled`.
- The two enum types are created in this migration, so the CHECKs may use their values in the same transaction (the PostgreSQL limit applies only to values added to an existing type).
- No backfill: existing `centre_settings` rows take the column defaults. Before this card only the seed writes `checked_in`, and the seed writes its attendance (T4).
- Risk: additive; roll-forward only.
- `api/test/booking/booking-constraints.e2e-spec.ts` gains one violating statement per constraint by name: a second live attendance row; `self_service` without a kiosk; a desk row with a kiosk; an upper-case hash; `off` with self check-in on.

### 3.3 ERD fragments (`api-dev` lands them with the schema, T1)
Diagram 1, `CentreSettings`: `CheckInMode checkInMode "default when_needed"` and `bool selfCheckInEnabled "never with off"` lose "pending: check-in".

Diagram 3: add the relation `CheckInKiosk ||--o{ Attendance : "self check-ins"` and replace the `Attendance` block; add `CheckInKiosk`:
```mermaid
  Attendance {
    uuid id PK
    uuid centreId FK
    uuid personId FK "Person, diagram 1"
    uuid bookingId FK "nullable, P4 camp session"
    uuid staffId FK "nullable; the desk member who checked in"
    uuid kioskId FK "nullable; set for self_service only"
    date day "UK with person and booking among live rows"
    CheckInMethod method
    timestamptz checkedInAt
  }
  CheckInKiosk {
    uuid id PK
    uuid centreId FK
    uuid createdByStaffId FK "StaffMember, diagram 1"
    string tokenHash "sha256 hex, UK per centre"
    timestamptz lastUsedAt
    timestamptz revokedAt "revoked, never deleted"
  }
```
**Enums:** `CheckInMode` and `CheckInMethod` are listed already (unchanged).

**Entities rows:**
- `Attendance` | `checkin_attendance` | (replace) "Who came: one row per participant per booking and centre-local day, written by check-in (desk scan, desk without a code, or self check-in at a paired tablet). Soft-deleted when reception undoes a check-in the same day. `bookingId` is nullable, ready for camp sessions." | CHK-0–3, XC-25
- `CheckInKiosk` | `checkin_kiosk` (add) | "An entrance tablet paired by staff for self check-in. Holds only the sha256 of its token; revoked by the centre admin, never deleted." | CHK-0

**Design choices to append** (numbers continue after calendar's 59–62; renumber at landing):
63. **Completion is written by a sweep from the mode and the desk reasons, not derived per read.** Alternative: an effective status computed by every reader, as for stale holds. Why: the reasons need money and membership reads that a list or a search cannot afford per row; a 5-minute lag only delays a label.
64. **`checked_in` is final; `completed` is a presumption a no-show may overrule.** Alternative: complete checked-in bookings too; or a grace period before completion. Why: "who came" stays provable, and a forgotten no-show can still be marked the next day (calendar call 9).
65. **Attendance is soft-deleted on undo**, with a partial unique among live rows. Why: who undid what stays visible (`updatedBy`), and a re-check-in writes a fresh row.
66. **Self check-in uses paired device tokens** (`CheckInKiosk`), not a staff session on an unattended tablet or the customer's QR alone. Why: an unattended staff session exposes customer data; a QR-only public route would let anyone record attendance from home.

`Last updated: <date> — check-in`.

## 4. API contract

**Placement (architect's call 1, ADR draft A):** inside the booking module, which owns every booking write (calendar ADR-A): `api/src/booking/check-in/` (reasons, lookup, arrivals, check-in, undo), `api/src/booking/completion/` (the rule and `BookingCompletionService`), `api/src/booking/kiosk/` (kiosk management and self check-in), `api/src/booking/cron/booking-complete.task.ts`. `src/booking/config.ts` adds `CHECK_IN_TAG = 'check-in'`, `SELF_CHECK_IN_TAG = 'self-check-in'`, paths `CHECK_INS_PATH = 'check-ins'`, `LOOKUP_PATH = 'lookup'`, `ARRIVALS_PATH = 'arrivals'`, `CHECK_IN_PATH = 'check-in'`, `UNDO_PATH = 'undo'`, `KIOSKS_PATH = 'check-in/kiosks'`, `SELF_CHECK_IN_PATH = 'self-check-in'`, `KIOSK_PARAM = 'kioskId'`; `RECEPTION_PATH` and `BOOKING_PARAM` reused (calendar).

### 4.1 Routes
**Access:** staff controllers `Access.staff(StaffRoleEnum.RECEPTION)` at class level; the kiosk revoke overrides `CENTRE_ADMIN`. The kiosk controller `Access.kiosk()` at class level, nothing else. No route declares `{ support: true }`. Centre scope `required`; suspended → 503 (ADR-0033). Every answer carries `Cache-Control: no-store` (`NoStoreInterceptor`, customers). QR tokens travel in bodies only; path params are ids only.

| Verb + route | Access | Body / query | Response |
|---|---|---|---|
| `POST /reception/check-ins/lookup` | reception | `CheckInLookupDto` | 200 `CheckInViewDto` (`booking_view`) |
| `GET /reception/check-ins/arrivals` | reception | `customerProfileId?` | 200 `ArrivalsDto` |
| `POST /reception/bookings/:bookingId/check-in` | reception | `CheckInDto` | 200 `CheckInViewDto` |
| `POST /reception/bookings/:bookingId/check-in/undo` | reception | `{ expectedVersion: int }` | 200 `CheckInViewDto` |
| `POST /reception/check-in/kiosks` | reception | — | 201 `PairedKioskDto` |
| `DELETE /reception/check-in/kiosks/:kioskId` | centre_admin | — | 204 (idempotent) |
| `POST /self-check-in` | kiosk | `{ qr: string }` | 200 `SelfCheckInResultDto` |
| `GET /booking/rules` (booking, extended) | reception | — | 200 `BookingRulesDto` + `checkIn` |
| `PUT /booking/rules` (booking, extended) | centre_admin | `SaveBookingRulesDto` + `checkIn?` | 200 `BookingRulesDto` |

The `check-ins/*` literal routes live on their own controller (`CheckInController`), so no literal segment ever reaches `ParseUUIDPipe`.

### 4.2 DTOs
Whitelisted, `forbidNonWhitelisted`; QR `^[A-Za-z0-9_-]{43}$` (the booking token shape, else 400 `VALIDATION_FAILED`); ids `ParseUUIDPipe`; dates `IsLocalDate`; instants ISO with offset; money and minutes integers.
- **`CheckInLookupDto`** `{ qr?: string, bookingId?: uuid }`, exactly one (400 `VALIDATION_FAILED`). A QR of another centre or no booking → 404 (XC-3).
- **`CheckInViewDto`** `{ bookingId, version, status (effective), via: qr | manual (echo of how it was opened), mode, customer: { id, name, hasAccount }, booking: { activityName, resourceName, date, startMinute, endMinute, minutes, startsAt, endsAt }, participants: { firstName, lastName }[], needsCheckIn, state: { allowed, reason: off | too_early | already_checked_in | completed | not_active | null, opensAt: string | null }, reasons: CheckInReasonDto[], confirmations: CheckInConfirmationDto[], checkedIn: { at, method, byName: string | null } | null, undo: { allowed, reason: not_checked_in | day_over | null }, siblings: { bookingId, version, resourceName, status, allowed }[] (same order, same start), serverNow }`.
- **`CheckInReasonDto`** `{ kind: unpaid | debt | document_expired | document_unverified | verify_benefit, amountMinor: int | null, payLater: boolean | null, groupId: uuid | null, groupName: string | null, date: LocalDate | null }` (flat, so the generated zod schema stays simple; `date` = the expiry for `document_expired`, the validity end for `document_unverified`).
- **`CheckInConfirmationDto`** `{ kind: document_valid, groupId, groupName, validUntil: LocalDate | null }`.
- **`CheckInDto`** `{ expectedVersion: int, via: qr | manual, siblings: { bookingId: uuid, expectedVersion: int }[] (≤ 7, distinct, each in the same order and start, else 404 / 400) }`. Benefit-cards later adds an optional `benefitCards` array (additive).
- **`ArrivalsDto`** `{ mode, serverNow, items: ArrivalDto[] }`. Without `customerProfileId`: bookings with stored status `confirmed_*` or `checked_in`, `startsAt ≤ now + 60 min` and `endsAt > now`, by start then name, ≤ 50. With it: that profile's bookings of the centre-local today in the same statuses, ≤ 10 (a merged id → 409 `CUSTOMER_MERGED [survivorId]`, a foreign id → 404).
- **`ArrivalDto`** `{ bookingId, orderId, date, startMinute, endMinute, startsAt, resourceName, activityName, customerName, status, payment: { state, outstandingMinor }, needsCheckIn, checkedIn }`.
- **`PairedKioskDto`** `{ kiosk: KioskDto, token: string }` (the token is returned once and never again); **`KioskDto`** `{ id, createdAt, createdByName: string | null, lastUsedAt: string | null }`.
- **`SelfCheckInResultDto`** `{ outcome: checked_in | already_checked_in, firstName, activityName, resourceNames: string[], startMinute, endMinute }`.
- **`BookingRulesDto`** (booking) gains `checkIn: { mode, selfCheckIn, kiosks: KioskDto[] (live, newest first) }`; **`SaveBookingRulesDto`** gains `checkIn?: { mode, selfCheckIn }` (absent = unchanged, so the booking web form keeps working until T9 sends it). `mode off` with `selfCheckIn true` → 400 `VALIDATION_FAILED`.

**Positional details** (ADR-0014): `CHECK_IN_NOT_ALLOWED [reason, opensAt?]` (reason as `state.reason`, plus `ended` from the kiosk); `CHECK_IN_UNDO_NOT_ALLOWED [reason]`; reused `BOOKING_CHANGED [version]` (calendar), `CUSTOMER_MERGED [survivorId]`.

**New `ErrorCode` values** (T1; cs + en copy owned by the web tasks): `CHECK_IN_OFF`, `CHECK_IN_NOT_ALLOWED`, `CHECK_IN_UNDO_NOT_ALLOWED`, `SELF_CHECK_IN_OFF`, `SELF_CHECK_IN_NEEDS_DESK`, `KIOSK_LIMIT_REACHED`. Reused: `BOOKING_CHANGED`, `CUSTOMER_MERGED`, `VALIDATION_FAILED`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`.

**Mappers:** `CheckInViewMapper.toDto(row, extra: { reasons, confirmations, mode, staffNames, siblings, now, timezone })`, `ArrivalsMapper.toDto(rows, extra: { reasons, settled, mode, now, timezone })`, `KioskMapper.toDto(row, extra: { staffNames })`, `SelfCheckInMapper.toResult(rows, outcome)`. The pure `check-in-rules.ts` and `completion-rule.ts` compute `state`, `undo` and `needsCheckIn`; no mapper touches the database.

**Calendar DTO additions** (additive, T5): `ReceptionBookingDto.actions.checkIn: { allowed, reason }` and `actions.undoCheckIn: { allowed }`; `BookingHoverDto.checkIn: { allowed }`; `BookingHistoryDto.details` gains `method?` and `reason?` (`ended`, `check_in_undone`).

**Client impact:** web `npm run generate-api`; mobile regenerates in `verify`.

### 4.3 Query budget
- Lookup: booking with its order siblings, participants and booker names (1), settings (1), reasons (§7.1: line totals `groupBy` 1, `settledByBooking` 1, `otherDebtMany` 1, document memberships with groups 1), staff names (1), `recordView` (1). Arrivals: the same over ≤ 50 bookings, without `recordView`. Both are served by `booking (centre_id, status, ends_at)` and the existing indexes.
- Budget p95 ≤ 200 ms server time on the seeded dev stack. T2 measures it with 20 sequential calls each and records the numbers in the running notes, as booking §5.1 does for NFR-3.

## 5. Business rules per service

### 5.1 Reasons (`CheckInReasonsService`, `PaymentReasonSource`, `DocumentReasonSource`, T2)
§2.2. The sources batch over the given bookings: one `orderLine.groupBy` by `bookingId` over `TOTAL_LINE_KINDS`, one `settledByBooking`, one `otherDebtMany`, one membership query (the bookers' non-revoked memberships in non-archived `desk_verified` / `document` groups with `validUntil ≥ min(date) − 365 d` or open). The pure `reason-rules.ts` turns the rows into reasons and confirmations.

### 5.2 Lookup and arrivals (`CheckInLookupService`, `ArrivalsService`, T2)
- Mode `off` → 409 `CHECK_IN_OFF` for the lookup and the arrivals list (the screen shows G-K11); the calendar and hover previews answer `state.reason off` instead.
- Lookup by QR: `findFirst({ where: { qrToken } })` under RLS (the per-centre unique, booking Choice 49); null → 404. By id: `findFirst({ where: { id } })`; null → 404. Then siblings (`orderId`, same `startsAt`, not the booking), reasons, the view, `recordView(tx, bookerProfileId, 'booking_view')`.
- Arrivals: §4.2 windows; reasons for `needsCheckIn`; payment state from the payment source's figures.

### 5.3 Check-in and undo (`CheckInService`, T5)
§2.3 and §2.6 in this order: settings (mode `off` → 409 `CHECK_IN_OFF`); the booking (404) and each sibling (404 when foreign or outside the order or start, 400 for duplicates); `check-in-rules` per booking (409 `CHECK_IN_NOT_ALLOWED [reason]` for the scanned one; a sibling that is no longer allowed → 409 the same, nothing written); `CustomerProfileLock.share`; per booking the version-checked update (P2025 → 409 `BOOKING_CHANGED [current version]`), the attendance rows (a P2002 on `checkin_attendance_one_live`, mapped by the model written per ADR-0042 → 409 `BOOKING_CHANGED`), the event; then the fresh view. The reasons are evaluated once, before the writes, and recorded in the event.

### 5.4 Completion (`BookingCompletionService`, `BookingCompleteTask`, T6)
§2.4. `completion-rule.ts` (pure): `shouldComplete(mode, reasons) = mode === 'off' || (mode === 'when_needed' && reasons.length === 0)`. The task loops `TenantDb.run(centreId, tx => service.completeBatch(tx, now, cursor, 200))` per centre until a batch returns fewer than 200 rows. Schedule `*/5 * * * *`; the deployment entry joins the hosting open question with the other cron jobs. Dev: `node -r ts-node/register -r dotenv/config src/cron/booking-complete.ts`.

### 5.5 Kiosks and self check-in (`KiosksService`, `SelfCheckInService`, T3 and T7)
- Create: `ConfigScope.lock()` (exact count); self check-in enabled and mode not `off` (else 409 `SELF_CHECK_IN_OFF`); live kiosks < 10 (else 409 `KIOSK_LIMIT_REACHED`); `randomBytes(32)` → base64url token, sha256 hex stored; audit `CheckInKiosk` create (`AuditService`, fields `createdByStaffId` only; never the hash); answer the token.
- Revoke: `revokedAt = now` when live; audit; already revoked or never existed at this centre → 204 / 404 respectively.
- Self check-in: §2.7, through `CheckInService.checkInCore(tx, bookings, { method: 'self_service', kioskId })`, so desk and kiosk share one write path.

### 5.6 Rules (`BookingRulesService`, booking, extended in T3)
`checkIn` present → write `checkInMode` / `selfCheckInEnabled` when changed, audited as `CentreSettings` changed fields (booking §5.5). Turning self check-in off or the mode to `off` keeps the kiosks paired: they answer 409 `SELF_CHECK_IN_OFF` until it is on again.

## 6. Concurrency, tenancy and audit

- **Optimistic version** on every check-in, undo and completion write. A desk and a kiosk racing on one booking: one 200, the desk loser gets 409 `BOOKING_CHANGED` and the web reloads the view ("already checked in"), the kiosk loser re-reads and answers 200 `already_checked_in`. The sweep racing a check-in or a no-show skips silently. Proven on real PostgreSQL in `api/test/pg/check-in-concurrency.e2e-spec.ts`: desk ∥ kiosk on one booking → exactly one attendance row, no 404 or 500; check-in ∥ calendar no-show → one wins, the other 409; the sweep ∥ check-in on an ended booking → one final status, events consistent.
- **Profile lock:** check-in takes `CustomerProfileLock.share` (it writes person-referencing rows). Undo and completion do not: they never read a person. The customers merge step (`src/booking/merge/booking-profile-merge.ts`, customers) also re-points `Attendance.personId` from the duplicate's self person to the survivor's (customers §7.3 "check-in re-points attendance"), with its preview count `attendance`.
- **No hard locks** on bookings. Kiosk creation takes `ConfigScope.lock()`.
- **Tenancy:** both new tables forced-RLS with composite FKs; the cron task sets the centre per `TenantDb.run`; the kiosk guard reads the kiosk under the host's centre, so a jih token on sever is unknown (401). Foreign `bookingId`, sibling ids, `customerProfileId`, `kioskId` → 404 (XC-3); a jih QR on sever → 404.
- **Audit:** bookings through `BookingEvent` (who, when, from → to), as customer-booking decided; kiosks and settings through `AuditService`. Personal-data views per §2.3. No personal data or QR token in events, logs or URLs; `logging-pii.e2e-spec.ts` gains a lookup by QR, a check-in and a self check-in, and asserts that no name, phone, QR token or kiosk token appears.

## 7. Seams and integration points

### 7.1 Reason sources (`src/booking/check-in/check-in-reasons.port.ts`)
```ts
export const CHECK_IN_REASON_SOURCES = Symbol('CHECK_IN_REASON_SOURCES')
export interface CheckInSubject {
  bookingId: string; orderId: string; bookerProfileId: string; activityId: string; date: LocalDate; startsAt: Date; endsAt: Date
}
export interface CheckInReasonSource {
  /** Stable name: 'payment', 'document'; later 'benefit'. */
  readonly name: string
  /** Reasons and confirmations per booking id, batched over the subjects. */
  evaluate(tx: TenantTx, subjects: readonly CheckInSubject[], now: Date): Promise<Map<string, CheckInFindings>>
}
```
- `CheckInReasonsModule` (`src/booking/check-in/check-in-reasons.module.ts`) provides the ordered array through one factory in that file; v1 lists `PaymentReasonSource`, `DocumentReasonSource`. `BookingModule` and `BookingCronModule` (which gains `SettlementModule`) both import it.
- **Benefit-cards** adds `BenefitReasonSource` (`verify_benefit` with the declared cards) by importing its class file only (ADR-0038 pattern), produces `attention = verify_benefit` in calendar `attention.ts`, and extends `CheckInDto` with `benefitCards`.

### 7.2 Settlement (`src/sales/settlement/settlement.port.ts`, additive)
```ts
/** Per booking: what its booker owes past due on anything except this booking's own share (CHK-2 "debt"). */
otherDebtMany(tx: TenantTx, items: readonly { bookingId: string; profileId: string }[], now: Date): Promise<Map<string, number>>
```
- Interim binding: `owedPastDue(profile)` for each item. Only fee parts count as debt in v1 (booking §1.1), so a booking's own charge share is never in it.
- Posting contract for the ledger binding: `owedPastDue(profile)` minus the booking's own outstanding share counted in it (booking §18.5 allocation), never below 0.

### 7.3 Completion (`src/booking/completion/booking-completion.service.ts`, exported)
`completeIfDone(tx, bookingIds: readonly string[], now: Date): Promise<string[]>` (the ids completed). Binding for **payments** (after a settlement of an ended, still-confirmed booking) and **benefit-cards** (after confirming cards of an ended one). `booking-public-surface` lists it.

### 7.4 Web seams
- `web/src/components/check-in/reasonRows.ts`: the ordered row renderers per reason kind (`unpaid`, `debt`, `document_*`) with optional actions. Payments adds "Přijmout" to `unpaid` / `debt`; benefit-cards adds the MultiSport block for `verify_benefit`.
- Calendar `bookingActions.ts` (calendar): "Check-in" (the filled primary, visible when `actions.checkIn.allowed`) and "Vrátit check-in" (list, when `actions.undoCheckIn.allowed`). This lifts calendar D2 for check-in. `hoverRows.ts`: the "Check-in" button when `checkIn.allowed` (lifts that part of calendar D1).
- Customers `cardActions.ts` (customers): "Check-in" when the card has an upcoming booking dated the centre's today and the mode is not `off`; it fetches `arrivals?customerProfileId=` → one → the dialog; several → the pick list (G-K9); none → toast "Dnes nemá rezervaci k odbavení".

### 7.5 Later cards (binding notes)
- **payments:** "Přijmout" on the unpaid and debt rows (`reasonRows.ts`); `completeIfDone` after settling an ended booking.
- **benefit-cards:** §7.1; BEN-4 (an unconfirmed benefit-card booking is a no-show) stays a reception action unless benefit-cards decides otherwise; `completeIfDone` after "N cards used".
- **student-status:** card type and number on the "Ověřit studenta" dialog; the expiry e-mail. The document reasons need no change.
- **customer-data-gdpr:** attendance rows are personal data: in the export, and anonymised with the person.
- **import (XC-27):** imported attendance, if a source system has it, needs a `CheckInMethod` value of its own (open question).
- **notifications:** nothing from this card.

## 8. Dependency-cruiser rules (`api/.dependency-cruiser.cjs`, T1)

| Rule | From | To (forbidden) |
|---|---|---|
| `check-in-pure` (new) | `^src/booking/(check-in/(check-in-rules\|reason-rules)\|completion/completion-rule)\.ts$` | `^(src/(?!booking/(bookings/booking-status\|check-in/check-in-reasons\.port)\.ts$\|catalogue/availability/(availability\.types\|local-time)\.ts$\|common/)\|generated\|node_modules/@nestjs\|node_modules/@prisma)` |
| `kiosk-minimal-surface` (new) | `^src/booking/kiosk/` | `^src/(booking/(desk\|calendar\|me\|availability)/\|customer-desk/\|pricing/)` |

Changed: `booking-public-surface` allows `check-in/check-in-reasons\.port`, `check-in/check-in-reasons\.module`, `completion/booking-completion\.service` and `cron/booking-complete\.task` among its targets. The web gets no new rule: `features/check-in` and `features/self-check-in` stay apart through `features-not-to-each-other`; the shared pieces live in `web/src/components/check-in/`, `web/src/components/qr-scan/`, `web/src/components/group-membership/` and `web/src/utils/kioskToken.ts` (`components-not-to-features` keeps them feature-agnostic).

## 9. Seed (`api/prisma/seed/check-in.seed.ts`, after reception in `index.ts`; T4)

Idempotent: fixed ids (`CHECK_IN_IDS` in `seed/people.ids.ts`), instants from the run's centre-local today `D` and now, the booking seed's cancel-overlapping-first rule (booking §10). Every run restores the check-in seed bookings to their seeded status, replaces their attendance rows and events, and un-revokes nothing it did not create. `N` = the first Badminton slot start ≥ now + 30 min that ends by closing today, else D+1 8:00 (dev-environment note: QE runs the seed between 8:00 and 20:00 so `N` is today and check-in is open).

**Rules:** jih `when_needed`, self check-in on, one live seeded kiosk whose token is a random value discarded at seed time (the rules screen shows a row; nobody can use it); sever `everyone`, self check-in off.

**jih, today (CHK-0, CHK-2):**
- **K1** test-customer (Jana Nováková; Studenti and Členové valid): Badminton Kurt 1 at `N`, 60 min, `confirmed_paid` (seeded paid at revision 0) → no reason, confirmation "Studenti platné do …" (the drawn row). Self check-in evidence (her QR from `GET /me/bookings/<k1>`).
- **K2** desk "Ondřej Malý": a Studenti `desk_verified` membership from D−400 to D−30 (granted by test-reception); Badminton Kurt 2 at `N`, `confirmed_paid` → `document_expired` (student-status reuses this profile).
- **K3** desk "Filip Novotný": Badminton Kurt 3 at `N`, `confirmed_unpaid`, pay later, at the list's price → `unpaid`.
- **K4** desk "Lenka Marková": a two-court order, Tenis Kurt 3 and Kurt 4 at `NT` (the first whole hour after now, so check-in is open and it is in the arrivals window; after 21:00 D+1 8:00; Badminton has only Kurt 1–4, and Tenis Kurt 1 is the calendar's week evidence), `confirmed_paid` → the siblings case.
- Eva Svobodová's today Squash booking (customers, calendar Kurt 2 18:00) → `debt` 150 Kč (customers' fee) plus "Studenti platné do 31. 12. 2026"; the CHK-3 evidence from the calendar and her card.
- **K5** desk "Martin Krátký": Badminton Kurt 4, `[E − 60 min, E)` where `E` is the latest Badminton slot boundary ≤ now, `confirmed_paid` → completed by the first sweep.
- **K6** desk "Filip Novotný": Badminton Kurt 4, `[E − 120 min, E − 60 min)`, `confirmed_unpaid` → stays `confirmed_unpaid` after the sweep (`unpaid`). When `E − 120 min` is before the day's opening, K5 and K6 use yesterday 20:00–21:00 and 19:00–20:00 (inside the 48 h lookback).
- Calendar's 6 morning `checked_in` Squash bookings get their attendance rows (`desk_manual`, staff test-reception, `checkedInAt = startsAt + 2 min`), so every seeded `checked_in` booking has attendance.

**sever, today (`everyone`):** Tennis (60-minute slots, Court 1–2): **S1** test-customer's sever profile, Court 1 at sever's `NT`, `confirmed_paid`; **S2** Petr Dvořák's sever profile, Court 2 at sever's `NT`, `confirmed_paid`; **S3** desk "Anna Horváthová", Court 1, the hour ending at sever's latest whole hour ≤ now (before 9:00: yesterday 20:00–21:00), `confirmed_unpaid` → all three `needsCheckIn`; S3 stays open after the sweep. S1's QR scanned on jih → 404 (XC-3).

**Reassigned seed lines (with reasons):**
- "1 MultiSport booking with 2 cards" → benefit-cards (no benefit tables yet).
- "1 customer claiming student without verification" → the card that first writes `customer_claimed` (no v1 path); this card proves the rule with an e2e fixture.
- "1 unpaid 400 CZK" → K3 at the Badminton list's price (Squash 15–22 is the calendar's full day; Jiří Novák's 19:00 booking is the same case when QE runs after 18:00).
- "A centre setting 'off' plus a booking past its end with nobody marked → stays confirmed until reception marks no-show" → under `off` the booking completes by itself and reception can still mark the no-show afterwards (§2.4, §2.5, architect's call 2); QE proves it by switching jih to `off` on the rules screen and restoring it.
- "Self check-in enabled at Jih; a paid booking self-checked-in via the entrance tablet" → K1 through a kiosk QE pairs (the seeded kiosk has no usable token by design).

## 10. Web (strict)

**Routes** (`web/src/app/routes.ts`): `CHECK_IN_ROUTE = '/check-in'` (reception and up, `RequireStaff`), `SELF_CHECK_IN_ROUTE = '/self-check-in'` (no sign-in). Search params on `/check-in`: `booking` (the open result, an id) only; the QR never enters a URL.

**Navigation:** `StaffLayout` "Check-in" after "Zákazníci", before "Platby dne" as drawn, hidden when the mode is `off` (read from `GET /booking/rules`, cached).

**`screen-reception-check-in`** → `web/src/features/check-in/`:
- `CheckInShell.tsx`: the drawn appbar at every width (logo "Check-in", the calendar icon to `/calendar`, the avatar menu with "Samoobslužný režim na tomto zařízení" when self check-in is on, and sign-out; G-K12). The page is built for a tablet or phone held at the desk, so it does not use the sidebar (architect's call 8).
- `CheckInView.tsx`: two columns from 768 px (`minmax(0,1fr) 380px`, `var(--section)` gap, as drawn); below 768 px one column with the result in a bottom sheet (G-K10). The left column has `ScanPane.tsx` (the shared `QrScanner`, the caption "Namiřte kameru na QR kód z e-mailu nebo aplikace"), the field "Bez kódu: jméno nebo telefon…" = `CustomerSearchField` pick mode (customers) with `limit` 6, and `arrivals/ArrivalsList.tsx` ("18:00 · Eva Horáková · Kurt 4 · zaplaceno", a ✓ for checked in, refetched every 30 s and on focus; picking a customer filters it to their today's bookings with a removable chip, G-K2). The right column has the shared `CheckInPanel` (idle G-K3).
- A scan pauses the scanner, calls `POST /reception/check-ins/lookup { qr }` and shows the result; the same token within 3 s is ignored; a new code replaces an unacted result. A scanned code also matches the customer search's QR rule (customers §2.2), so a pasted or keyboard-wedge token in the field finds the booker and the filtered list.
- `web/src/components/check-in/` (shared by this screen, the calendar and the customer card): `CheckInPanel.tsx` (badge "Kód načten" after a QR, "Bez kódu" otherwise (D5); 48 px avatar, name `t-card`, "18:00 Kurt 2" `tnum`, "Squash · 60 min"; "Zkontrolujte" with `ReasonRow.tsx` per reason and the confirmation rows with `b-checked`; the unpaid row in `warning-tint` (D2); siblings as pre-ticked checkboxes "Odbavit i Kurt 4" (G-K9); the 64 px block "Odbavit" filled with the confirm interaction 5.2/2 ("Odbaveno"); then "Odbaveno 18:02 · Petra K." and the text button "Vrátit check-in" (G-K7); the refusal states G-K8), `CheckInDialog.tsx` (the panel in an `AppDialog` for CHK-3, G-K14), `reasonRows.ts` (§7.4), `useCheckInLookup.ts`, `useCheckIn.ts`.
- Document actions: "Ověřit studenta" opens `web/src/components/group-membership/VerifyDocumentDialog.tsx`, moved from customers' `card/VerifyDialog.tsx` on this second use (patterns: "Shared helpers move on their second use"); "Už není student" confirms and calls customers' revoke route; both re-run the lookup.
- `web/src/components/qr-scan/QrScanner.tsx` + `useCameraState.ts`: wraps `qr-scanner@1.4.2` (MIT; native `BarcodeDetector` where present, its worker otherwise), loaded as a lazy chunk; rear camera preferred; the scan frame `rc-scan` as drawn; states G-K1 (asking, denied, no camera, not a secure address, paused). An `aria-live` region announces each result.
- `kiosk/StartKioskDialog.tsx`: explains that the tablet switches to self check-in and signs the staff member out, then pairs (§2.7) through `web/src/utils/kioskToken.ts` (`localStorage` key `bts-kiosk-token`, every access in try/catch; lost storage means pairing again).

**Self check-in** → `web/src/features/self-check-in/` (G-K16–G-K19): `SelfCheckInView.tsx` (full screen, the centre logo and colours, the scanner, "Naskenujte QR kód z e-mailu nebo z aplikace"), `KioskResult.tsx` (success in `success-tint` "Vítejte!" over "Jana · Badminton · Kurt 1 · 18:00–19:00" (the first name as stored: Czech vocatives cannot be derived reliably); "Už jste odbaveni"; "Zastavte se prosím na recepci"; "Check-in začne v 17:00"; "Tento kód tu neznáme"; each returns to scanning after 6 s with a visible countdown), `UnpairedView.tsx` ("Tento tablet není spárovaný. Spáruje ho recepce v Check-inu." and "Přihlášení personálu"). A 401 clears the token and shows the unpaired view. All targets ≥ 64 px.

**Rules card** (`web/src/features/booking-rules/`, booking): `CheckInCard.tsx` as drawn (three `SelectableCard`s, the toggle "Samoobslužný check-in"; copy D4; the toggle disabled under "Vypnuto" with its caption), `KioskList.tsx` (G-K20: "Spárované tablety", rows "Spárováno 30. 10. 2026 · Petra K. · naposledy dnes 18:02", "Odpojit" for centre admins with a confirm), `bookingRules.schema.ts` gains `checkIn`.

**Calendar and card entries:** §7.4; the calendar's `BookingHistory.tsx` rows for the new details (G-K15).

**i18n:** `checkIn.*`, `selfCheckIn.*`, `bookingRules.checkIn.*`, `errors.<CODE>` in cs and en. **Checklist (strict):** tokens only, `--mui-*` asserted on the reason rows (`warning-tint`), `b-checked`, the success state of "Odbavit" and the kiosk result; ≥ 44 px everywhere, the drawn 64 px "Odbavit", ≥ 64 px on the kiosk; the result card enters with the 8 px rise, the arrivals rows with the list stagger on first view only; the loader 300 ms / 400 ms rule; reduced motion respected; full keyboard use (NFR-5).

### 10.1 Deviations from the mockups (each gets its strict-mode line in the running notes)
- **D1** The result hides "Ověřit 2× MultiSport v aplikaci MultiSport", its caption and the card stepper until benefit-cards.
- **D2** The unpaid row hides "Přijmout" until payments, and the drawn combined line "Nezaplaceno 185 Kč · Dluh · storno 22. 10." becomes two rows from the data: "Nezaplaceno 320 Kč · tato rezervace" and "Dluh 150 Kč · starší poplatky".
- **D3** The document row names the group ("Studenti: platné do 31. 12. 2026") instead of the drawn "Student:", since document groups are generic (§2.2).
- **D4** Rules card copy: "Jen když je co řešit · Nezaplaceno nebo dluh, neověřený nebo propadlý student" (no MultiSport until benefit-cards); "Všichni · Docházka každé rezervace" (no "příprava na turnikety": CHK-4 is P6).
- **D5** The badge reads "Kód načten" only after a scan; a booking opened from the list, the search, the calendar or the card shows "Bez kódu".
- **D6** The arrivals list rows add a ✓ for a checked-in booking; rows needing check-in under "Všichni" read "čeká na check-in" in the caption.

### 10.2 Gap drawings (the orchestrator draws them with `/generate-mockups` in gap mode before the web tasks)
Scanner screen (before T8):
- **G-K1** Camera states: asking for permission, denied ("Povolte kameru v nastavení prohlížeče, nebo hledejte bez kódu"), no camera, not a secure address (the page must be served over https), scanning, paused after a hit.
- **G-K2** Arrivals: loading skeleton, error with "Zkusit znovu", empty ("V příští hodině nikoho nečekáme"), a checked-in row, a picked customer as a removable chip with their bookings, a picked customer without a booking today.
- **G-K3** The result column before any scan ("Naskenujte kód nebo vyberte rezervaci") and while loading.
- **G-K4** Nothing to check: "Není co řešit" with the confirmation row only, "Odbavit".
- **G-K5** Document rows: expired with "Ověřit studenta" and "Už není student"; unverified; the row after a renewal (valid, with "Cena této rezervace se nemění", Q1).
- **G-K6** Unpaid and debt as two rows (D2); both together with a document row.
- **G-K7** After check-in: "Odbaveno" (the confirm end state), "Odbaveno 18:02 · Petra K." or "· samoobslužně", "Vrátit check-in" and its confirm; the undone state.
- **G-K8** Refusals: too early ("Check-in začne v 17:00"), already checked in, completed ("Rezervace proběhla"), cancelled / no-show / expired, unknown or foreign code ("Kód nepatří k rezervaci tohoto centra"), `BOOKING_CHANGED` (refreshed with a short note).
- **G-K9** A multi-court booking with "Odbavit i Kurt 4" ticked; a sibling already checked in; a customer with several bookings today (the pick list).
- **G-K10** Phone width (360–767 px): scanner, field, list, the result as a bottom sheet; tablet portrait 768 px.
- **G-K11** Check-in off: "Check-in je v tomto centru vypnutý" (+ "Pravidla rezervací" for centre admins).
- **G-K12** The avatar menu and the "Samoobslužný režim na tomto zařízení" confirm dialog.
- **G-K13** Desktop width (≥ 1100 px) of the screen.

CHK-3 entries (before T8):
- **G-K14** The check-in dialog from the calendar panel, the hover card's "Check-in" button, the panel's "Check-in" filled action and "Vrátit check-in" list action, and the customer card's action row with "Check-in".
- **G-K15** Calendar history rows: "Check-in · Petra K.", "Samoobslužný check-in", "Proběhlo", "Check-in vrácen · Petra K.", "Nedostavil se" after "Proběhlo".

Self check-in and rules (before T9):
- **G-K16** Kiosk unpaired.
- **G-K17** Kiosk idle with the centre's look; camera denied ("Zavolejte prosím recepci").
- **G-K18** Kiosk results: success, already checked in, see reception, too early, ended, unknown code, a network error; the return countdown.
- **G-K19** Kiosk with self check-in turned off or revoked.
- **G-K20** The check-in card v1 (D4), the disabled toggle under "Vypnuto", the paired tablets list, its empty state ("Žádný spárovaný tablet. Spárujte ho na tabletu v Check-inu."), "Odpojit" confirm.
- **G-K21** "Moje rezervace": the badges "Odbaveno" (upcoming in progress and past) and "Proběhlo", if booking's G20 does not draw them.

## 11. Tasks

At most 3 in parallel. Phase A: T1. Phase B: T2 ∥ T3 ∥ T4. Phase C: T5 ∥ T6. Phase D: T7. **Gap drawings G-K1–G-K21 before phase E.** Phase E: T8 ∥ T9. Phase F: QE. Each task appends to the LOCKED plan's `## Implementation notes (running)` as it works and commits from a private index (`.wiki/dev-environment.md`, "Several agents at once"). **Per-task gate:** `npm run ts:check`, `npm run lint:check`, `npm run knip` in the touched workspace plus the touched test files; the full `node scripts/verify.mjs` (and `npm run test:e2e:pg` in `api/`) runs at each phase end.

**Tokens:** as the calendar design §12 (`tok`, `ctok`, `$ADMIN`, `$REC`, `$CUST`, `$SREC`, `J='-H "Host: jih.localhost"'`, `S='-H "Host: sever.localhost"'`), plus `QR=$(curl -s $J -H "Authorization: Bearer $CUST" localhost:8080/me/bookings/<k1> | jq -r .qrToken)` and `KIOSK=$(curl -s -X POST $J -H "Authorization: Bearer $REC" localhost:8080/reception/check-in/kiosks | jq -r .token)`.

**T1 (api-dev): schema, migration, ERD, seams.**
- Files: `api/prisma/schema.prisma` + migration `*_check_in` (§3.2); `docs/erd.md` (§3.3, Choices 63–66, `Last updated`); `src/prisma/soft-delete.extension.ts` (`Attendance`); `src/common/dto/error.dto.ts` (6 codes); `src/sales/settlement/{settlement.port.ts, interim-settlement.ts}` (`otherDebtMany`); `src/booking/check-in/{check-in-reasons.port.ts, check-in-reasons.module.ts}` (port and empty-source module); `src/booking/config.ts`; `src/logging/logging.interceptor.ts` (`x-kiosk-token`); `api/.dependency-cruiser.cjs` (§8).
- Interfaces: §7.1 port; `Settlement.otherDebtMany(tx, items, now)`.
- Tests: `booking-constraints.e2e-spec.ts` (§3.2); `test/sales/interim-settlement.e2e-spec.ts` (`otherDebtMany` equals `owedPastDue`); `tenancy-invariants` green unchanged.
- Accept: drift check empty; seed twice → identical counts.
- Evidence (psql, real stack): `\d+ checkin_attendance` and `\d+ checkin_kiosk` show the partial unique and the CHECKs; `select check_in_mode, self_check_in_enabled from centre_settings` → `when_needed | f` per centre; `UPDATE centre_settings SET self_check_in_enabled = true, check_in_mode = 'off'` → CHECK violation; a `bts_app` read of `checkin_kiosk` without `app.centre_id` → 0 rows.

**T2 (api-dev; after T1): reasons, lookup, arrivals.**
- Files: `src/booking/check-in/{payment-reason.source.ts, document-reason.source.ts, reason-rules.ts, check-in-rules.ts, check-in-reasons.service.ts, check-in.controller.ts, check-in-lookup.service.ts, arrivals.service.ts, check-in.dto.ts, check-in-view.mapper.ts, arrivals.mapper.ts}`, the sources in `check-in-reasons.module.ts`; `src/booking/booking.module.ts`; tests `test/booking/{check-in-lookup.e2e-spec.ts, check-in-arrivals.e2e-spec.ts, check-in-rules.e2e-spec.ts (probe, pure)}`.
- Interfaces: `CheckInReasonsService.evaluate(tx, subjects, now): Promise<Map<string, CheckInFindings>>`; `checkInState(booking, mode, now): CheckInState`; `needsCheckIn(mode, reasons)` (pure, in `check-in-rules.ts`).
- Tests: each reason and confirmation (frozen clock: expired 1 and 366 days ago, revoked, imported, a `customer_claimed` fixture, a non-document desk group ignored, a membership valid on another date); unpaid per booking of a two-court order (`settledByBooking`); debt excluding the booking's own share; each `state.reason` at its boundary (start − 61 / − 60 min); siblings; QR shape 400; foreign QR, id and profile 404; merged profile 409; arrivals windows and limits; `booking_view` coalesced; `Cache-Control: no-store`; query budget (§4.3, 20 calls each, numbers in the notes).
- Evidence (`$J`, `$REC`): `POST /reception/check-ins/lookup {"qr":"'$QR'"}` → K1, `reasons []`, `confirmations [document_valid Studenti]`, `state.allowed true`; `{"bookingId":"<k2>"}` → `document_expired`, `date` = D−30; `{"bookingId":"<k3>"}` → `unpaid`; `{"bookingId":"<eva today>"}` → `debt 15000`; `{"bookingId":"<k4 tenis kurt 3>"}` → `siblings [Kurt 4]`; `GET /reception/check-ins/arrivals` → K1–K4 with `needsCheckIn` false, true, true, false; the same `$QR` with `$S` and `$SREC` → 404; psql: one `booking_view` row by test-reception for K1.

**T3 (api-dev; after T1): rules settings, kiosks, `Access.kiosk()`.**
- Files: `src/booking/rules/{booking-rules.dto.ts, booking-rules.service.ts, booking-rules.mapper.ts}` (booking); `src/booking/kiosk/{kiosks.controller.ts, kiosks.service.ts, kiosk.dto.ts, kiosk.mapper.ts, kiosk-token.ts (pure: create, hash)}`; `src/auth/authorization/{access.decorator.ts, access.guard.ts, kiosk-access.reader.ts, kiosk-context.store.ts}`, `src/auth/authentication/jwt-auth.guard.ts`, `src/auth/route-access.ts`; `src/audit/audit.service.ts` (`CheckInKiosk`); tests `test/booking/{check-in-kiosks.e2e-spec.ts, booking-rules.e2e-spec.ts (check-in cases)}`, `test/auth/{route-access-inventory.e2e-spec.ts (the kiosk kind), access.e2e-spec.ts (kiosk cases)}`.
- Interfaces: `Access.kiosk()`; `KioskAccessReader.findLive(tx, tokenHash): Promise<{ id } | null>`; `KioskContextStore.get(): { kioskId } | null`; `createKioskToken(): { token, hash }`, `hashKioskToken(token)`.
- Tests: save mode and toggle, `off` + toggle 400, audit changed fields, absent `checkIn` unchanged; create when on, `SELF_CHECK_IN_OFF` when off, the 11th → `KIOSK_LIMIT_REACHED`, the token once, only the hash stored; revoke as reception 403, as admin 204 twice, foreign 404; guard: missing, unknown, revoked, foreign-centre token → 401; a staff JWT on the kiosk route → 401; a kiosk token on a staff route → 401; the header redacted in the request log.
- Evidence (`$J`): `PUT /booking/rules` as `$ADMIN` with `checkIn {"mode":"when_needed","selfCheckIn":true}` → 200; `$KIOSK` creation as `$REC` → 201 with a 43-character token; psql: `token_hash` = `sha256($KIOSK)`; `DELETE …/kiosks/<id>` as `$REC` → 403.

**T4 (api-dev; after T1): seed.** Files: `api/prisma/seed/{check-in.seed.ts, index.ts, people.ids.ts}`; the `.wiki` lines go to the report (dev-environment: seed between 8:00 and 20:00; the seeded kiosk has no usable token). Accept: seed twice → identical counts; a checked-in, completed, undone or no-show-marked seed booking is restored by a rerun. Evidence: psql per §9 (K1–K6 and S1–S3 statuses, Ondřej's membership ending D−30, 6 attendance rows for the calendar's morning bookings, jih `when_needed` + self check-in, sever `everyone`).

**T5 (api-dev; after T2): check-in, undo, calendar and customers amendments.**
- Files: `src/booking/check-in/{check-in.service.ts, attendance.ts}` (+ routes on `check-in.controller.ts`); calendar's `src/booking/desk/{booking-fees.service.ts, staff-fee-preview.ts, reception-booking.mapper.ts, reception-booking.dto.ts, booking-hover.mapper.ts}` (no-show from `completed`, `actions.checkIn`, `undoCheckIn`, hover `checkIn`, history details); customers' `src/booking/merge/booking-profile-merge.ts` (attendance); tests `test/booking/{check-in.e2e-spec.ts, booking-fees.e2e-spec.ts (completed cases), customer-merge.e2e-spec.ts (attendance re-pointed)}`, `test/pg/check-in-concurrency.e2e-spec.ts`, `test/logging/logging-pii.e2e-spec.ts`.
- Interfaces: `CheckInService.checkIn(tx, bookingId, dto, actor)`, `undo(tx, bookingId, expectedVersion, actor)`, `checkInCore(tx, bookings, { method, staffId | kioskId, via })`.
- Tests: §2.3 and §2.6 each rule; attendance per participant with `day` in the centre zone (a booking at 23:30 local); methods; siblings in one transaction (a stale sibling → 409, nothing written); version race; the event details; undo restores `confirmed_paid` vs `confirmed_unpaid`, soft-deletes, refuses the next day; re-check-in after undo writes a new row; no-show from `completed` with the fee and strike, refused from `checked_in`; the lock call asserted (`jest.spyOn`, PGlite); merged attendance.
- Evidence (`$J`, `$REC`): `POST /reception/bookings/<k3>/check-in {"expectedVersion":<v>,"via":"manual","siblings":[]}` → 200 `checked_in`, `reasons [unpaid]`; psql: one `checkin_attendance` row (`desk_manual`, staff of test-reception, `day` = D) and the event; the same call again → 409 `BOOKING_CHANGED`; `…/check-in/undo` → 200 `confirmed_unpaid`, the row has `deleted_at`; check in K4 Tenis Kurt 3 with Kurt 4 as sibling → 2 bookings, 2 attendance rows; rerun the seed.

**T6 (api-dev; after T2): completion.**
- Files: `src/booking/completion/{completion-rule.ts, booking-completion.service.ts}`, `src/booking/cron/{booking-cron.module.ts, booking-complete.task.ts}`, `src/cron/booking-complete.ts`; tests `test/booking/booking-complete.e2e-spec.ts` (boots `BookingCronModule`, as `hold-expiry.e2e-spec.ts` does).
- Interfaces: `BookingCompletionService.completeBatch(tx, now, cursor, limit): Promise<{ completed: number; next: Cursor | null; fetched: number }>`, `completeIfDone(tx, bookingIds, now)`.
- Tests: per mode (frozen clock): `when_needed` paid completes, unpaid / debt / expired document stays; `off` completes unpaid; `everyone` writes nothing; the 48 h lookback; the keyset cursor over 450 rows of which 300 stay open (the loop ends); suspended centre skipped; imported history skipped; a race with check-in (skip); `completeIfDone` beyond 48 h; idempotent second run.
- Evidence: `node -r ts-node/register -r dotenv/config src/cron/booking-complete.ts`; psql: K5 `completed` with a `system` event, K6 still `confirmed_unpaid`, S3 still `confirmed_unpaid`; then `POST /reception/bookings/<k5>/no-show` (calendar) with its preview fee as `$REC` → 200 `no_show`; rerun the seed.

**T7 (api-dev; after T3 and T5): self check-in.**
- Files: `src/booking/kiosk/{self-check-in.controller.ts, self-check-in.service.ts, self-check-in.dto.ts, self-check-in.mapper.ts}`; tests `test/booking/self-check-in.e2e-spec.ts`; `test/pg/check-in-concurrency.e2e-spec.ts` (desk ∥ kiosk); `logging-pii.e2e-spec.ts` (kiosk token and QR absent).
- Tests: §2.7 each rule and outcome: allowed, already, see reception for each reason kind, too early, ended, off / toggle off / mode off → `SELF_CHECK_IN_OFF`, unknown and foreign QR 404; siblings without reasons checked in, siblings with reasons left; actor `customer`, method `self_service`, `kioskId` set; `lastUsedAt` throttled; the answer carries the first name only.
- Evidence (`$J`): `curl -s -X POST $J -H "X-Kiosk-Token: $KIOSK" -H 'Content-Type: application/json' localhost:8080/self-check-in -d '{"qr":"'$QR'"}'` → 200 `checked_in`, `firstName "Jana"`; again → 200 `already_checked_in`; K2's QR (from psql, dev only) → 409 `SELF_CHECK_IN_NEEDS_DESK`; the same with `$S` → 401; after `DELETE …/kiosks/<id>` as `$ADMIN` → 401; rerun the seed.

**T8 (web-dev; after T2, T5 and G-K1–G-K15): scanner screen, panel, dialog, calendar and card entries.** Files: §10 `features/check-in/*`, `components/check-in/*`, `components/qr-scan/*` (+ `qr-scanner@1.4.2`), `components/group-membership/VerifyDocumentDialog.tsx` (moved; customers' import updated), routes, `StaffLayout.tsx` nav, calendar's `detail/bookingActions.ts`, `hover/hoverRows.ts`, `BookingHistory.tsx` (calendar), customers' `card/cardActions.ts`, i18n, RTL + MSW tests (the far-timezone pattern; the scanner mocked at the `qr-scanner` boundary; the 3 s dedupe; no lookup in a URL; the dialog from each entry). Evidence (agent-browser, test-reception + TOTP, `http://jih.localhost:5173/check-in`): the list shows K1–K4; K1's token pasted into the field → the list filtered to Jana → her row → the result ("Bez kódu", "Studenti platné do …") → "Odbavit" → "Odbaveno" → the ✓ in the list; K2 → "Ověřit studenta" → 30. 6. 2027 → the row turns valid; K3 → the unpaid row, "Odbavit" anyway; K4 → "Odbavit i Kurt 4"; "Vrátit check-in" on K3; the calendar's Eva block → hover "Check-in" → the dialog with "Dluh 150 Kč"; Eva's card → "Check-in"; `--mui-*` asserted on the rows and "Odbavit"; at 375 px the bottom sheet. The camera itself: the Playwright fake-camera run (QE) and the device handoff (QE).

**T9 (web-dev; after T3, T7 and G-K16–G-K21): kiosk, pairing, rules card.** Files: §10 `features/self-check-in/*`, `features/check-in/kiosk/StartKioskDialog.tsx`, `utils/kioskToken.ts`, `features/booking-rules/{CheckInCard.tsx, KioskList.tsx, bookingRules.schema.ts, BookingRulesView.tsx}` (booking), routes, i18n, tests (the token never sent with the bearer; a 401 clears it; the countdown with fake timers). Evidence (agent-browser): as test-centre-admin the rules card as drawn under D4, "Vypnuto" disables the toggle, save and reload; as test-reception on `/check-in` → "Samoobslužný režim na tomto zařízení" → signed out of Keycloak (a reload of `/calendar` asks for sign-in) → `/self-check-in` shows the idle scanner; after the admin's "Odpojit" the next scan attempt shows the unpaired view. The kiosk reads the camera only (no text input), so its scan is proven by T7's curl and QE's fake-camera spec, and the device handoff covers a real camera.

**QE (phase end, quality-engineer):** runs `npm run test:e2e`, `npm run test:e2e:pg` and `node scripts/verify.mjs`, then the real stack per the doctrine (seed between 8:00 and 20:00). Authors and commits `e2e/web/specs/check-in.spec.ts`, `e2e/web/specs/self-check-in.spec.ts` and `e2e/web/support/qrVideo.ts` (writes a `.y4m` clip of a booking QR from the `qrcode` module matrix: grey Y plane, U and V at 128), launching Chromium with `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream --use-file-for-fake-video-capture=<clip>`; each spec reruns the seed in `afterAll`. Flows:
- CHK-2: the fake camera reads K1's code on `/check-in` → the result → "Odbavit"; the 8-item checklist at 768, 1024 and 375 px.
- CHK-0 `when_needed`: K1 none, K2 document, K3 unpaid, Eva debt; the sweep run by hand → K5 `completed`, K6 open; `off` (switched on the rules screen) → K6 completes after a sweep, then a no-show on it → 200; restore; sever `everyone` as test-sever-reception → S1–S3 need check-in and S3 stays open.
- CHK-3: from the calendar panel, the hover card and Eva's card.
- Self check-in: pair a tablet context, the fake camera with K1's code → "Vítejte!" with "Jana · Badminton · Kurt 1"; K2's code → "Zastavte se prosím na recepci"; revoke → the unpaired view.
- STU-1: K2 re-verified from the result; "Už není student" on a QE profile.
- XC-25: psql attendance per person and day; undo and re-check-in.
- XC-3: S1's code on jih → "Kód nepatří k rezervaci tohoto centra"; a jih kiosk token on sever → 401.
- Device handoff (stated in the report, not claimed): the camera on a real iPad Safari and an Android Chrome tablet over https (focus, glare, low light, a cracked phone screen), and the kiosk left running for a day.

### 11.1 Security test plan
- **Staff routes** (`expectStaffProtected`, every reception check-in route and the kiosk management routes): no token 401; a customer token → the unknown-route 404; foreign-centre staff (test-sever-reception on jih) → 404; no `otp` → 403 `TWO_FACTOR_REQUIRED`; reception revoking a kiosk → 403; reception `PUT /booking/rules` → 403 (booking's).
- **Kiosk route:** no header, an unknown, revoked or foreign-centre token → 401; a staff or customer JWT alone → 401; the kiosk token on every staff route → 401 (it is not a bearer); the route inventory pins `Access.kiosk()` to exactly `POST /self-check-in`.
- **Support** (`expectSupportProtected`, customers): an active grant holder gets 404 on every check-in route; the inventory still pins customers' four support routes.
- **XC-3** (`expectForeignCentre404`): `bookingId` and sibling ids, `customerProfileId`, `kioskId`, and a sever QR in the lookup and the kiosk body on jih.
- **Whitelist 400s:** `status`, `method`, `staffId`, `kioskId`, `day`, `checkedInAt`, `bookingIds`, `force` on check-in; `token`, `tokenHash` on kiosk creation; `firstName`, `bookingId` on self check-in; both `qr` and `bookingId`, neither; a QR of the wrong shape; duplicate siblings, more than 7; `checkIn.kiosks` on the rules save; `off` with self check-in on.
- **Mode gates:** every check-in route under `off` → 409 `CHECK_IN_OFF`; kiosk creation and self check-in with the toggle off → 409 `SELF_CHECK_IN_OFF`.
- **Tokens:** the kiosk token appears in exactly one response and never in the database (only its hash), logs, audit rows or events; the QR token never in a URL, log or event (asserted on written rows and `logging-pii.e2e-spec.ts`); `Cache-Control: no-store` on every answer.
- **Minimal disclosure at the kiosk:** the answer and the refusals carry no surname, phone, amount or reason kind (asserted on the DTO shape).
- **Personal-data log:** append-only (customers' grant); one `booking_view` per coalescing window for lookups; none for the arrivals list or the kiosk.

## 12. Review focus
- One reasons evaluation for the screen, the arrivals list, the kiosk and the sweep; payment figures only from `SETTLEMENT` (`settledByBooking`, `otherDebtMany`) and `TOTAL_LINE_KINDS`; document rules only from group join and validity rules.
- The status machine of §2.1: no path writes `completed` except the sweep and `completeIfDone`; nothing writes `no_show` automatically; `checked_in` never becomes `completed`; no-show from `completed` only.
- Every write version-checked, P2025 and P2002 mapped at the call site to 409 (ADR-0042), never the global 404; siblings all or nothing.
- The profile share lock before attendance; the merge step re-points attendance.
- `Access.kiosk()` cannot authorise anything but `POST /self-check-in`; the token is hashed at rest and redacted in logs; the kiosk reveals a first name only.
- The sweep is bounded (48 h, keyset) and per centre in `TenantDb.run`; it reads the current mode.
- Web: no QR or token in URLs; the kiosk token never travels with a bearer; the scanner is a lazy chunk; copy promises no payment, MultiSport, turnstile or re-pricing the system does not do (D1, D2, D4, Q1).

## 13. Risks
- **Three in-flight cards underneath** (booking, customers, calendar). Mitigation: the Dependency line at the top; T5 and T8 list every foreign file they touch.
- **Camera in the browser** needs a secure context: a tablet on the LAN over plain http gets no camera. Mitigation: dev runs on `*.localhost` (secure); production is https; the denied and insecure states say what to do and the search still works. Real-device behaviour is the QE handoff.
- **Every pay-later booking needs the desk in v1** (no desk payments before P2): under "only when needed" they stay open after the end until checked in or marked. Mitigation: calendar Q1 accepted this for internal builds; payments calls `completeIfDone`.
- **An unattended tablet with a kiosk token.** Mitigation: the token can only self-check-in bookings without desk reasons at its own centre, shows first names only, and the admin revokes it in one click.
- **Seed time dependence** (`N`). Mitigation: §9 rule and the dev-environment note.

## 14. Questions for the owner
1. **A student whose status expired books at the regular price. When reception re-verifies the card at check-in, the booking keeps the regular price** (the confirmed price is the price charged, PRC-7); the student price applies from the next booking. Re-pricing at the desk would need a price revision and a refund or a lower charge, which only payments can settle. **Recommendation:** keep the confirmed price in v1; the result says "Cena této rezervace se nemění" so nobody promises otherwise. Revisit with payments if desks ask.

### 14.1 Architect's calls (recorded, overrulable)
1. Check-in lives in the booking module (`check-in/`, `completion/`, `kiosk/`), which owns every booking write.
2. `completed` = ended and needed nothing; under `off` every booking completes (the card's "stays confirmed" seed line is replaced), and reception can still mark a no-show from `completed`.
3. Document groups (desk-verified, document validity) drive the student reasons generically; an expired status is flagged for 365 days; imported memberships count as verified.
4. Check-in offers and performs the order's same-start sibling courts in one action; each court keeps its own status, event and attendance.
5. The completion sweep runs every 5 minutes over the last 48 hours; older open bookings wait for reception or `completeIfDone`.
6. Nothing becomes a no-show automatically, under any mode.
7. A check-in can be undone until the end of the booking's local day; attendance is soft-deleted.
8. The scanner screen uses its drawn appbar at every width, not the staff sidebar.
9. Check-in opens 60 minutes before the start and has no upper bound at the desk; the kiosk stops at the end.
10. Reasons never block a desk check-in; any reason blocks a self check-in.
11. Self check-in uses tablets paired by staff (device tokens, hashed, revocable by the centre admin, at most 10).
12. Opening a check-in view is a logged `booking_view`; the arrivals list shows names unlogged.
13. Check-in settings ride on `GET` / `PUT /booking/rules`; `checkIn` absent on a save means unchanged.
14. The camera scan uses `qr-scanner@1.4.2` as a lazy chunk; a pasted or wedge-scanned token goes through the customer search's existing QR rule.

## 15. ADR drafts (draft, number at wiki-sync; after the calendar's)
- **ADR-A — Check-in lifecycle and desk reasons.** A centre's `checkInMode` (`when_needed` default, `off`, `everyone`) decides which ended bookings complete by themselves. One `CheckInReasonsService` over the `CHECK_IN_REASON_SOURCES` port (v1: payment through `SETTLEMENT`, documents through desk-verified document groups; benefit cards later) feeds the scanner, the arrivals list, the kiosk and the sweep. `checked_in` (desk or kiosk, version-checked, undoable the same day) is final; `completed` is written only by the `booking-complete` sweep (every 5 minutes, 48 h lookback, current mode) or `completeIfDone`, and a no-show may still follow it; nothing becomes a no-show automatically. Check-in writes one `Attendance` per participant per booking and day under the profile share lock, and the order's same-start sibling courts in the same action. Implements CHK-0–CHK-3, XC-25, BKG-10; closes the calendar §7.4 note; ERD Choices 63–65.
- **ADR-B — Self check-in through paired kiosk tokens.** An entrance tablet is paired by a signed-in reception, which then signs out of Keycloak; the tablet keeps a 32-byte token, stored server-side as its sha256 (`CheckInKiosk`, unique per centre, at most 10 live, revoked by the centre admin, audited). `Access.kiosk()` accepts only `X-Kiosk-Token` (redacted in logs), only on `POST /self-check-in`, and never a bearer. A self check-in needs the toggle on, no desk reason, and the time before the end; it answers a first name and the courts only. Extends ADR-0016; ERD Choice 66.
- **ADR-C — Camera QR scanning in the browser.** `qr-scanner@1.4.2` (native `BarcodeDetector` where present, a worker otherwise), loaded lazily by the shared `QrScanner` component, rear camera, secure contexts only; the regression specs feed Chromium's fake camera with a generated `.y4m` clip of a booking QR. Implements CHK-2 without hardware (spec §9 "no hardware").

## 16. Open questions

**This card closes:**
- Check-in's completion rule must leave a no-show possible after the end (calendar): no-show from `completed` (§2.5).
- Every write that changes a booking's look calls `BookingTouch.touch` (calendar), for check-in: every check-in write updates the booking row itself, so the stamp follows without it.
- Check-in re-points attendance on merge (customers §7.3): §6.

**New:**
- Re-pricing a booking after a desk re-verification (Q1). Owner: owner, then payments.
- Deployment entry for `booking-complete` (hosting, with the other cron jobs).
- https for reception tablets and phones on the centre's network (the camera needs a secure context). Owner: hosting.
- A per-kiosk rate limit if a tablet is abused (the per-IP limit of ADR-0012 applies now). Owner: the security review (XC-23).
- Imported attendance (`CheckInMethod` value for imports) if a source system exports visits. Owner: the import card (XC-27).
- Attendance in the GDPR export and anonymisation. Owner: customer-data-gdpr.
- Attendance statistics for centres on "Všichni". Owner: design, when a centre asks.
- `customer_claimed` memberships have no producer; the `document_unverified` reason waits for one. Owner: student-status (or STU-3).

**Reassigned:** the MultiSport check-in block and seed line → benefit-cards; "Přijmout" and desk payment → payments; the unverified-claim seed line → the card that writes `customer_claimed`; the "off" seed line → QE's rules-screen flow (§9).

## Card update for `/wiki-sync`

- **Status:** Discovery → In progress when `/team-lead` locks the plan; link the LOCKED plan doc.
- **Mockup anchors:** unchanged; add the gap drawings G-K1–G-K21 once drawn.
- **API surface:** replace the indicative list with §4.1 (`POST /reception/check-ins/lookup`, `GET /reception/check-ins/arrivals`, `POST /reception/bookings/:bookingId/check-in` and `/undo`, kiosk pairing and revoke, `POST /self-check-in`, `checkIn` on `/booking/rules`); `GET /me/bookings/:id/qr` is dropped (the QR is in `MyBookingDto`, customer-booking).
- **ADRs affecting this feature:** the drafts A–C once landed, plus ADR-0016, ADR-0038 (port pattern), ADR-0041, ADR-0042, and the customer-booking (settlement, multi-court ADR-H), customers (profile lock, personal-data views, merge) and calendar (desk writes, live stamp) drafts once landed.
- **Binding invariants:**
  - One reasons evaluation (`CheckInReasonsService`) for the scanner, the arrivals list, the kiosk and the completion sweep; money only through `SETTLEMENT`.
  - `completed` only by the sweep or `completeIfDone`; `checked_in` is final; a no-show may follow `completed`; nothing becomes a no-show automatically.
  - Every check-in writes one live `Attendance` per participant under the profile share lock; undo soft-deletes it the same day.
  - Every write is version-checked and races answer 409, never 404.
  - The kiosk token is hashed at rest, redacted in logs, accepted only by `POST /self-check-in`; the kiosk shows a first name only.
  - No QR or kiosk token in URLs, logs or events.
- **Seed lines:** as §9 (reassigned lines listed there).
- **Deviations D1–D6 and gap drawings G-K1–G-K21:** as §10.
- **Notes (user-editable section, kept verbatim):** append one line saying that the calendar's binding note on no-shows after the end is answered by §2.5 (no-show from `completed`).
