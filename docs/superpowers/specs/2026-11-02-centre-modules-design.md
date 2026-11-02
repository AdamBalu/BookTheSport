# Centre modules: design (2026-11-02)

Card: `.wiki/features/centre-modules.md`. Plan: `docs/superpowers/plans/2026-11-01-centre-modules.md`. Effective fidelity: **guided** (card), because this changes implemented screens; the owner still reviews looks. Risk: **high** for permissions, api refusal, migration and anything that moves pass value; **medium** for screens; **low** for frames.

## 1. Intent and scope

Some centres take no reservations. At a bouldering gym a person buys a program of 10 entries or has student status verified, and walks in. This card lets the platform operator switch parts of the system off per centre. Everything a switched-off module owns disappears from every screen, is refused by the api, and comes back untouched when it is switched on again. It also adds what such a centre needs and doesn't have today: entry with no booking.

**In scope:** eight flags on `Centre`, the console switches, one global guard with a tag on every route, the refusal to switch off while something is live, the off state of jobs and mail, entry with no booking (customer entry code, desk scan, today's list), the Rezervace-off home page and staff landing, one new seeded centre, the import's answer to a module set.

**Out of scope:**
- Pricing tiers, billing for the service and a tier that writes the flags (PLT-4). The flags are what a tier will drive later.
- A centre admin switch of any kind. Centre admins have none and don't see what is off (owner).
- Entry with no booking at a self check-in tablet (§2, decision 11).
- Entry-code rotation, a stored photo for reception, turnstiles (CHK-4).
- Benefit cards with no booking. They need a booking today (§3); walk-in schemes are a later card.
- The mobile app: none exists.

Ideas only from other products; no code, text or UI is copied.

## 2. Decisions

Per the owner's standing rule, all decided and recorded here. Nothing goes back to the owner.

| # | Question | Decision | Why, and what was rejected |
|---|---|---|---|
| 1 | The record | Eight `boolean NOT NULL DEFAULT true` columns on `centre` (§4.1) | `CentreResolver` reads `centre` before any tenant context, so a set on that row costs no extra query and no RLS exception. Defaults make every existing centre all-on with no backfill and every new centre all-on with no change to `create`. A tier later writes eight booleans. *Rejected:* a 1:1 table (a join on every request, a row that can be missing, a new RLS allowlist entry); a row per module (absence has to mean something); an enum array (CHECKs and typed reads get worse) |
| 2 | Module list | `reservations`, `passes`, `vouchers`, `credit`, `onlinePayments`, `studentStatus`, `benefitCards`, `checkIn`. Memberships go with passes, discount codes with vouchers | The card's proposal, confirmed. A membership and a pass are one kind of holding to a customer, and a discount code is a code at the same field as a voucher |
| 3 | Dependencies | **Two rules only** (§3): Rezervace or Permanentky stays on; Benefit cards need Rezervace and Check-in. All else stands alone | Once a centre must sell something, Kredit, Poukazy, Online platby, Studentský status and Check-in always have something to attach to. *Rejected:* a dependency per module, which adds rows that can never fire |
| 4 | Online platby under Kredit top-ups | Not a dependency. Kredit on with Online platby off means desk top-ups only | CRD-1 has both routes; the online one is refused and its block hidden |
| 5 | Benefit cards without Rezervace | Refused by the dependency | `BenefitCardUse` hangs off a booking, and BEN-3, BEN-4 need its check-in |
| 6 | Check-in without Rezervace | Allowed. Check-in then means entry with no booking (§6) | The owner's bouldering gym. Rule 1 guarantees Permanentky is on then |
| 7 | How a dependency shows and is enforced | A dependent switch is disabled with one caption line naming what it needs; a parent with a dependant on shows the same below it. Api 409 `MODULE_NEEDS`; DB CHECKs as the last word. **No cascade** | Switching a parent off must never silently switch off a child whose own live check has not run |
| 8 | Entry code | One QR per customer per centre, `CustomerProfile.entryToken`, created the first time the customer opens it | A code per pass means a customer picks before reaching the desk, and shows nothing for a membership. Random token, as the booking's. *Rejected:* an HMAC of the id (no way to drop it on erasure) |
| 9 | What a scan does | One thing to take and no entry yet today: it takes it at once, with "Vrátit vstup". Anything else writes nothing and asks | The owner's "a scan takes one entry"; CHK-2's "one action". A camera re-reading the code lands on "already today", which writes nothing, so a double read costs nothing |
| 10 | Several passes | A **dropdown** of what can be taken, preselected: valid membership, then the pass ending soonest, then the fewest left | Open-ended list, so a dropdown (owner). Reception confirms with one button |
| 11 | Kiosk | **Not offered with no booking.** `POST /self-check-in` is `all(reservations, checkIn)`, and the tablet shows its existing off state | An unattended scan of a screenshot-able code would move money, with nobody to see the name, no picker and nobody to undo it |
| 12 | 1× single entry | A 1× pass in the existing catalogue, sold through the existing sale dialog. No new entity. After the sale the panel asks the lookup again, which takes the entry | Confirms the card. A holder is always a customer profile, reached through the existing walk-in dialog. Anonymous tickets are rejected: attendance and a receipt need a person |
| 13 | Membership at the door | A valid membership counts as an entry: no use drawn, no posting, attendance only | A monthly member at a bouldering gym has nothing to draw. It sits first in the dropdown |
| 14 | Attendance | Every entry writes `Attendance` with `bookingId` null, the existing nullable column, plus what it was taken from (§4.2). More than one a day is allowed; the second one asks | XC-25 left booking null for this. Same table, same copy, same erasure treatment |
| 15 | `check-in` reasons with no booking | Only the document reason, as a **note** that never blocks. `unpaid` and `verify_benefit` have no booking to be about; `debt` cannot exist with Rezervace off, which refuses open money (§5) | A pass is already paid. `documentFindings` is pure and reused |
| 16 | A bookable activity with Rezervace off | `Activity.bookable` is read as false. `PASS_USE_NEEDS_BOOKING` doesn't apply, and nothing rewrites the column | A centre leaving reservations keeps its customers' passes usable, and switching back on restores every activity as it was |
| 17 | Effective values | Off **never writes** a setting. Check-in off means `checkInMode` reads as `off` through one function; a stored mode, gateway account, provider, price list and policy stay | "Switching back on restores everything" holds by construction |
| 18 | Refusal status | **404 `MODULE_OFF`**, generic message, after authentication and access | A route that isn't there for this centre, as XC-3 reads. *Rejected:* 403 (it's not the caller's role), 409 (nothing the caller can resolve), 503 (that's the whole centre). The code lets a stale tab reload itself (§9.7) |
| 19 | Enforcement | One global `CentreModuleGuard`, fifth after `AccessGuard`, with `Needs.*` on every route; the inventory spec fails on an untagged route (§7) | Deny by default's own shape, and a new route can't forget |
| 20 | Nobody bypasses | Not platform support, not `prelive` staff. The operator works from the platform host, never through a centre's routes | One rule. A support reader reads what the centre has |
| 21 | Switching off while live | 409 `MODULE_LIVE` with every live item and its count in `details` (§5). Live is checked in tenant steps by each domain's own reader | The message names what is live, and the operator can act on it |
| 22 | Student status off | **Nothing counts as live.** Off stops new statuses, the reasons, the row and the mail; a verified row stays and lapses by its date | It holds no money and no promise of a service. Refusing would hold a centre hostage for up to a year |
| 23 | Check-in off | **Nothing counts as live** beyond the dependency. Reads as mode `off`, which CHK-0 already defines | A paired tablet keeps its token and shows the off state |
| 24 | Public boot data | `CentreContextDto.modules`, beside `offers`, in the blocking boot script | First paint is right, no request. It is public, as `offers` is; "don't see" is about screens, and a flag holds nothing of value |
| 25 | `offers` | Each flag ANDs its module in `offersOf`, so `racketSport`, `usePassesTab` and every reader follow with no change | The single point sport presets §12 promised |
| 26 | Staff landing | `STAFF_HOME_ROUTE` goes to `CHECK_IN_ROUTE` with Rezervace off, to `CUSTOMERS_ROUTE` if Check-in is off too | Today's entries are the arrivals list |
| 27 | Guests on the home page | A new public read of what is on sale, `GET /site/public/products` | The home page leads with buying, and a guest must see what and for how much |
| 28 | Import | Live rows of an off module **block** `check`; history and configuration **warn**; the module set is stamped on the check and a changed set refuses `commit` (§12) | The tool never refuses silently, and never leaves money invisible |
| 29 | New centres | All on, set afterwards in the console | `CreateCentreDialog` stays as it is. *Rejected:* a module step in creation, more clicks for the common case |
| 30 | Online platby at the seed | The new centre `stena` has Online platby on, beyond the card's list | "A customer can buy a 10× pass" needs a way to pay online |

## 3. The module set

| Module | cs | en | Stands alone? | Spec |
|---|---|---|---|---|
| `reservations` | Rezervace | Reservations | yes | BKG, CAL |
| `passes` | Permanentky a členství | Passes and memberships | yes | PAS, MEM |
| `vouchers` | Poukazy a slevové kódy | Vouchers and discount codes | yes | VOU |
| `credit` | Kredit | Credit | yes | CRD |
| `onlinePayments` | Online platby | Online payments | yes | PAY-1, PAY-6, CRD-1 online part |
| `studentStatus` | Studentský status | Student status | yes | STU |
| `benefitCards` | Benefitní karty | Benefit cards | **needs `reservations` and `checkIn`** | BEN |
| `checkIn` | Check-in | Check-in | yes | CHK |

**Rule 1:** `reservations` or `passes` stays on (409 `MODULE_CORE_REQUIRED`; CHECK `centre_modules_core`).
**Rule 2:** `benefitCards` on needs `reservations` and `checkIn` on (409 `MODULE_NEEDS`, `details` the missing or the dependant modules; CHECK `centre_modules_benefit`).

The existing rule that check-in mode `off` can't coexist with an enabled provider stays as it is (benefit-cards design §2.6).

## 4. Data

### 4.1 `Centre`

```prisma
// in model Centre, after suspendedAt
/// Centre modules design §3: what this centre has. Platform console only; a tier may drive it later.
moduleReservations   Boolean @default(true) @map("module_reservations")
modulePasses         Boolean @default(true) @map("module_passes")
moduleVouchers       Boolean @default(true) @map("module_vouchers")
moduleCredit         Boolean @default(true) @map("module_credit")
moduleOnlinePayments Boolean @default(true) @map("module_online_payments")
moduleStudentStatus  Boolean @default(true) @map("module_student_status")
moduleBenefitCards   Boolean @default(true) @map("module_benefit_cards")
moduleCheckIn        Boolean @default(true) @map("module_check_in")
```

Migration `<ts>_centre_modules`, generated, with the hand-written CHECKs appended:

```sql
ALTER TABLE centre ADD CONSTRAINT centre_modules_core CHECK (module_reservations OR module_passes);
ALTER TABLE centre ADD CONSTRAINT centre_modules_benefit
  CHECK (NOT module_benefit_cards OR (module_reservations AND module_check_in));
```

`ADD COLUMN … NOT NULL DEFAULT true` takes no table rewrite on PostgreSQL 11+, and `centre` is small. Snapshots carry the `centre` row and restore writes every column, so a restore brings its module set back with its data; old snapshots already refuse on the fingerprint. `IMPORT_COVERAGE` keeps `centre` excluded.

### 4.2 Entry with no booking

```prisma
// model CustomerProfile
/// Centre modules design §6: the code a customer shows at the desk. Created on first open; null after erasure.
entryToken String? @map("entry_token")
@@unique([centreId, entryToken])

// model Attendance
/// Set only with bookingId null: what this entry was taken from (centre modules design §6).
activityId      String?     @map("activity_id") @db.Uuid
passUseId       BigInt?     @map("pass_use_id")
membershipId    String?     @map("membership_id") @db.Uuid
/// Replay key of a desk entry: a double tap writes one.
clientRequestId String?     @map("client_request_id")
activity        Activity?   @relation(fields: [centreId, activityId], references: [centreId, id], onDelete: Restrict)
passUse         PassUse?    @relation(fields: [centreId, passUseId], references: [centreId, id], onDelete: Restrict)
membership      Membership? @relation(fields: [centreId, membershipId], references: [centreId, id], onDelete: Restrict)
@@unique([centreId, clientRequestId])
@@index([centreId, day])

// enum DataAccessKind
entry_view
```

Migration `<ts>_entry_without_booking`, generated, with one hand-written CHECK appended:

```sql
ALTER TABLE checkin_attendance ADD CONSTRAINT checkin_attendance_entry CHECK (
  (booking_id IS NULL OR (activity_id IS NULL AND pass_use_id IS NULL AND membership_id IS NULL))
  AND (pass_use_id IS NULL OR membership_id IS NULL)
  AND (booking_id IS NOT NULL OR method = 'imported' OR pass_use_id IS NOT NULL OR membership_id IS NOT NULL));
```

`checkin_attendance_one_live` is a partial index on `booking_id IS NOT NULL`, so it doesn't apply: several a day stay possible. `checkin_attendance_actor` holds, as the desk names a staff member and no kiosk. `PassUseKind.desk_visit` and `PassAdjustReason.recording_error` are the existing values.

**Personal data:** `checkin_attendance` stays `inCopy`, `kept`. `entry_token` is a credential, **not in the copy**, and erasure clears it (`CustomerPersonalData.erase`), so an anonymised profile has no code. A merged profile's token still resolves, to its survivor.

### 4.3 ERD delta

Landed by `api-dev` with each schema change: `Last updated` only, line 3 untouched.

**Diagram 1, `Centre` attributes:** add
```
bool moduleReservations "module flags default true (Choice N)"
bool modulePasses
bool moduleVouchers
bool moduleCredit
bool moduleOnlinePayments
bool moduleStudentStatus
bool moduleBenefitCards
bool moduleCheckIn
```
**Diagram 1, `CustomerProfile`:** `string entryToken UK "nullable, per centre; never in the copy"`.
**Diagram 3, `Attendance`:** `uuid activityId FK "nullable, entry only"`, `bigint passUseId FK "nullable, entry only"`, `uuid membershipId FK "nullable, entry only"`, `string clientRequestId UK "nullable, per centre"`. Relations are drawn as attributes (they point into diagrams 2 and 5).

**`Entities`:** `Centre` row adds "the eight module flags"; spec refs add MOD-1. `Attendance` row adds "or an entry with no booking, taken from a pass or a membership"; refs add CHK-5.
**`Enums`:** `DataAccessKind` + `entry_view`.
**`Design choices`, next free numbers:**
- **Module flags are columns on `Centre`.** Alternative: a 1:1 table or a row per module. Why: the resolver reads this row first anyway, and defaults make existing centres all-on with no backfill.
- **An entry with no booking is an `Attendance`.** Alternative: a new table. Why: XC-25 kept `bookingId` nullable for it, and the copy and erasure already cover the table.
- **The entry token is per customer, not per pass.** Alternative: one per pass. Why: reception picks what to take, and a membership has nothing to draw.

## 5. Refusing to switch off

A switch to off runs the module's readers in one tenant step, then the write in one platform step. Any live item is 409 `MODULE_LIVE`; `details` holds `kind:count` strings (`kind` alone where no count applies). The message is generic and the console builds the sentence. Counts are aggregates: nothing about a person leaves (XC-20).

| Module | Item `kind` | Exact definition (`now`, `today` = centre-local date) |
|---|---|---|
| `reservations` | `upcoming_bookings` | `Booking` with status in `UPCOMING_STATUSES` (the erasure list: held, confirmed_unpaid, confirmed_paid, checked_in), `endsAt > now`, origin not `imported_history` |
| | `open_bookings` | Status confirmed_unpaid, confirmed_paid or checked_in, `endsAt <= now`, origin not `imported_history`: ended and not closed, what only the desk or the sweep can close |
| | `unpaid_items` | `LedgerService.openItems(tx, now, …).total`: outstanding due parts, the desk's own list |
| `passes` | `live_passes` | `Pass` with `voidedAt` null, `validUntil` null or ≥ `today`, and any allowance with `remainingOf > 0`; includes one not yet started |
| | `live_memberships` | `Membership` with `voidedAt` null, `endsOn` ≥ `today` |
| `vouchers` | `live_vouchers` | `GiftVoucher` not voided, `validUntil` null or ≥ `today`, its ledger balance above 0 (the `held` query of `offersOf`) |
| `credit` | `credit_balances` | `LedgerAccount` of kind `customer_credit` with a non-zero balance; the count is accounts |
| | `refund_to_credit` | The current cancellation policy's `refundTarget` is `credit`. No count |
| `onlinePayments` | `live_payments` | `Payment` matching `protectingPaymentWhere(now)` with tender `gateway` |
| | `live_refunds` | `Refund` with status `pending`, `sending` or `needs_check` |
| `benefitCards` | `unconfirmed_cards` | `BenefitCardUse` with `cardsUsed` null on a booking in `OPEN_WHERE` |
| `studentStatus`, `checkIn` | none | Decisions 22, 23 |

- **Switching on** never refuses for a live reason, only for rule 2. It writes the flag and nothing else, so everything comes back as it was.
- **Same value:** 200 with no write and no audit entry.
- **Race:** the read and the write are two steps, and other replicas follow the cached set within 60 s, as suspension does (`CentreResolver`). A booking can land in that window. So `GET …/modules` reports live items for **off** modules too: the console shows "Vypnuto, ale: 1 nadcházející rezervace" and switching back on is one click. Nothing is lost; it's visible.
- **Audit:** `recordPlatform` with entity `Centre`, old and new flag sets in one entry. `centreId` is null there, so a centre admin's audit log doesn't show it.

## 6. Entry with no booking

### 6.1 What can be taken

For a profile (a merged one resolves to its survivor) at `now`:

1. **Memberships** with `voidedAt` null and `startsOn ≤ today ≤ endsOn`.
2. **Allowances** of passes with `voidedAt` null, `validOn(pass, today)`, `PassUsesService.available > 0`, where `activity.bookable` is false **or** `reservations` is off.

Order: memberships first; then passes by `validUntil` ascending with null last; then fewest available; then pass id, then allowance id. This one order fills the dropdown, and its first element is the preselected option.

### 6.2 Scan and pick

`POST /reception/entries/arrive` with `qr` (scan) or `customerProfileId` (picked by name). An unknown or foreign code, or an anonymised profile, is 404 (XC-3). It takes an advisory lock on `entry:<profileId>` for the transaction, so two desks can't both see "no entry yet" and write.

| Situation | `outcome` | Writes |
|---|---|---|
| `qr`, exactly one option, no live entry today, profile not blocked | `entered` | Takes it: `method desk_scan` |
| `customerProfileId`, any options, no live entry today | `choose` | Nothing. A name typed in error costs nothing |
| Several options | `choose` | Nothing |
| A live entry already today | `already_today` | Nothing; `lastEntryAt`, and the options |
| Blocked profile with options | `choose`, with `blocked: true` | Nothing; reception decides |
| No options | `nothing`; `endedPassName`, `endedOn` of the latest ended pass if any | Nothing |

Every answer logs a personal-data view (`entry_view`) in the same transaction, as the check-in lookup does.

`POST /reception/entries` with `customerProfileId`, `passId` + `allowanceId` **or** `membershipId`, `via`, `clientRequestId` takes a chosen option. It re-reads under the pass lock; an option that went away is 409 `PASS_NOT_APPLICABLE`.

**A pass entry** is the existing draw for one use: `pass_settlement` posting through `deskDrawEntries`, `PassUse` of kind `desk_visit`, audit entry on `Pass`. Refactor `PassDeskService.draw` into a public `drawCore(tx, pass, allowance, uses, clientRequestId)` both callers use, and move the `bookable` refusal into `draw` with decision 16's waiver. Then the `Attendance` row of the profile's `self` person, `day` = today, `staffId`, `activityId`, `passUseId`, `clientRequestId`.
**A membership entry** writes only the `Attendance` row with `membershipId`. No posting, no use.

**A replay** of `clientRequestId` answers the entry as it stands (advisory lock on the id, as `PassDeskService.replayOf`).

### 6.3 Undo

`POST /reception/entries/:entryId/undo`, reception and up, until the end of the entry's centre-local day (`undoState`'s rule, CHK-3's parity):
- A pass entry: `PassUse` of kind `adjustment`, `+1`, `recording_error`, through `adjustmentLedger`'s existing value path, so the value goes back.
- Then the `Attendance` row is soft-deleted, as a booking's undo does.
- After the day, or a second undo: 409 `ENTRY_NOT_UNDOABLE`, `details` `day_over` or `undone`. After the day, a centre admin still has the existing `adjust`.

### 6.4 Today's list

`GET /reception/entries`: this centre-local day's live entries, newest first, at most 100, with `total`. Names only, not a logged view, as `ArrivalsService` argues (check-in architect's call 12). A membership row has no remaining count.

### 6.5 The customer's code

`POST /me/entry-code` answers `{ token }`, creating it if null with `randomBytes(32).toString('base64url')`, the booking token's shape, so `search-query.ts`'s `QR_TOKEN` already keeps it out of a name search. `no-store`. The web shows it only when `checkIn && passes && !reservations`.

With every module on, no screen shows a code and no one holds one, so nothing changes. The routes stay open at such a centre (`all(checkIn, passes)`), where only non-bookable allowances count: pinned by one test on `jih`'s Sauna, used by no screen.

## 7. Enforcement

### 7.1 Tag and guard

`api/src/tenancy/centre-modules.ts` (pure; rule `centre-modules-pure`, §15):

```ts
export enum CentreModuleEnum { RESERVATIONS = 'reservations', PASSES = 'passes', VOUCHERS = 'vouchers', CREDIT = 'credit',
  ONLINE_PAYMENTS = 'onlinePayments', STUDENT_STATUS = 'studentStatus', BENEFIT_CARDS = 'benefitCards', CHECK_IN = 'checkIn' }
export type CentreModuleSet = Readonly<Record<CentreModuleEnum, boolean>>
export const moduleSetOf: (row: CentreModuleColumns) => CentreModuleSet
export const moduleColumnsOf: (set: CentreModuleSet) => CentreModuleColumns
export const MODULE_DEPENDENCIES: Partial<Record<CentreModuleEnum, readonly CentreModuleEnum[]>>
export const violatesRules: (set: CentreModuleSet) => { core: boolean; needs: CentreModuleEnum[] }
export const effectiveCheckInMode: (mode: CheckInModeValue, set: Pick<CentreModuleColumns, 'moduleCheckIn'>) => CheckInModeValue
```

`api/src/tenancy/needs.decorator.ts`, shaped like `Access`, class level with per-method override:

```ts
export type ModuleRequirement = { kind: 'core' } | { kind: 'all'; modules: readonly CentreModuleEnum[] } | { kind: 'any'; modules: readonly CentreModuleEnum[] }
export const Needs = { core: () => …, all: (...modules) => …, any: (...modules) => … }
export const getModuleRequirement: (reflector: Reflector, targets: readonly MetadataTarget[]) => ModuleRequirement | undefined
```

`ResolvedCentre` gains `modules: CentreModuleSet`, filled by `CentreResolver` (its `select` gains the eight columns). `CentreModuleGuard` is the **fifth** global guard, after `AccessGuard`:

- No requirement declared: throw (the inventory spec keeps this unreachable), the deny-by-default shape.
- `core`: true. `all` / `any` read `CentreContextStore.get().modules`, with no database read.
- A refused route: `AppException(404, MODULE_OFF, 'This is not available at this centre.')`.

**Order of answers**, unchanged for everything that already answers: unknown centre 404 → suspended 503 → rate limit → no token 401 → `prelive` 503 to non-staff → not staff here 404 (the unknown-route one) → no 2FA 403 → role 403 → **module 404**. So a caller who may not reach a route learns nothing about the module, and a tagged route with a bad body still answers `MODULE_OFF`, since pipes run after guards.

**Service-level gates** for what a tag can't see, through `requireModule(set, module)`, which throws the same `MODULE_OFF`. §7.3 lists them.

### 7.2 Routes

Handlers not listed in a group take their controller's tag. `core` is a declared decision, not a default.

| Tag | Controllers and routes |
|---|---|
| `core` | `AuditLog`, `CentreContext`, `Company`, all five `customer-data/*`, `CustomerCard`, `CustomerContact`, `CustomerDuplicates`, `CustomerList`, `Merge`, `CustomerNotes`, `CustomerSearch`, `SupportGrants`, `Me`, `WalkIn`, `Files`, `Health`, `DailyPayments`, `DeskPayments`, `MyBillingDocuments`, `ReceptionBillingDocuments`, `Refunds`, `ComgateNotify`, `PlatformCentres`, `PlatformMe`, `Snapshots`, `Restores`, `SupportRequests`, `CustomerGroups`, `CustomerMemberships`, opening schedules, exceptions and public hours, `Activities`, all `site/*` but the new products route, `Staff`; `Payments`' `GET /me/payments*`, `refresh`, `cancel`, `invoice`; `GET /me/orders/:orderId`; `GET /me/wallet`; `CustomerStanding`'s block |
| `all(reservations)` | `BookingAvailability`, `Bookings`, `Calendar`, `ReceptionBookings`, `DeskBookings`, `MyBookings`, `BookingRules`, `Watches`, `Resources`, `AddOns`, catalogue `Availability`, `ResourceClosures`, `PriceLists`, `Quotes`, `CustomerBookings`; `MyOrders`' `calendar.ics`; `CustomerStanding`'s `booking-limit/lift`, `pay-later` |
| `all(reservations, passes)` | `GET /reception/bookings/:id/pass-options`, `POST` and `DELETE /reception/bookings/:id/pass` |
| `all(reservations, checkIn)` | `CheckIn` (including `unresolved-cards`), `Kiosks`, `SelfCheckIn` |
| `all(checkIn, passes)` | new `Entries`, `POST /me/entry-code` |
| `all(passes)` | `ReceptionPasses` (draw, adjust); pass and membership void and preview |
| `all(vouchers)` | `Codes` (both), `DiscountCodes`; voucher void and preview; `GET /me/vouchers/:id/pdf`, `GET /reception/vouchers/:id/pdf` |
| `any(passes, vouchers)` | `Products`, `MyHoldings`' `holdings`, `dates`, `ReceptionHoldings`' `products`, `dates`, `holdings`, `GET /me/products`, `GET /me/products/at-desk`, `POST /reception/product-sales`, new `GET /site/public/products` |
| `all(credit)` | `DeskCredit`, `CreditRestore`, `CustomerCredit`, `MeCreditSpend`, `CreditSettings`, `GET /me/wallet/entries` |
| `all(credit, onlinePayments)` | `POST /me/wallet/top-ups` |
| `all(onlinePayments)` | `PaymentGateway`; `POST /me/product-orders`, `POST /bookings/orders/:id/pay`, `POST /me/orders/:id/payments`, `POST /me/debts/payments` |
| `all(benefitCards)` | `BenefitProviders`, `BenefitReport` |

**Must stay `core`, and pinned by name in the spec:** `POST /payments/comgate/notify`, every refund route, `GET /me/payments*` with `refresh` and `cancel`, `POST /me/data-export`, `DELETE /me/account`, `POST /customers/:id/anonymise`, `GET /customer-data/retention`.

### 7.3 Service-level gates

| Where | Rule when off |
|---|---|
| `Products` create and patch | `kind` pass or membership needs `passes`; gift voucher needs `vouchers`. A list leaves the off kinds out |
| `ProductOrdersService.getShop`, `getDeskShop`, `start`; `HoldingsService.getDeskShop`; `DeskProductSalesService.sell`; `PublicSiteService.products` | The same by kind. `getShop` is `[]` with `onlinePayments` off, so `BuyList` lists desk products with "Koupíte na recepci"; `getDeskShop` is unchanged |
| `HoldingsMapper` allowance | `bookable` reads `activity.bookable && reservations`, so the customer card's "Odečíst vstup" follows |
| `GET /me/wallet` | `topUp.online` is false with `onlinePayments` off, so `TopUpBlock` shows its existing at-the-desk block. `topUp.presetsMinor` stays readable |
| `DeskPaymentsService` preview and record | Tender `credit` needs `credit`, `voucher` needs `vouchers` |
| Booking methods: `GET /booking/*`, `confirm` | One function `effectivePaymentMethods(activity.paymentMethods, set)`: gateway→`onlinePayments`, credit→`credit`, pass→`passes`, voucher→`vouchers`, benefit_card→`benefitCards`. No write to the column. A method off in `confirm` answers its existing refusal |
| `RefundsService`, `SETTLEMENT.refund` | Target `credit` with `credit` off: 404 `MODULE_OFF` for a person's choice; a policy can't hold it, as §5's item and the next row keep it out |
| `BookingRulesService.save` | `refundTarget: credit` with `credit` off: 409 `REFUND_TARGET_UNAVAILABLE`. `dto.checkIn` with `checkIn` off is ignored, so the stored mode stays |
| Every `checkInMode` reader (`check-in.service`, `check-in-lookup.service`, `arrivals`, `booking-completion`, `kiosks`, `self-check-in`, `booking-hover.*`, `reception-booking.mapper`, `reception-bookings`, `booking-rules.mapper`, `benefit-providers.service`) | Through `effectiveCheckInMode`, so off behaves as CHK-0's "Vypnuto" |
| `DocumentReasonSource`; `me.mapper` `documentStatuses`; `CustomerMemberships` grant; `CustomerGroups` create and patch with `validityKind: document` | `studentStatus` off: no findings, an empty list, 404 `MODULE_OFF`, 404 `MODULE_OFF` |
| `ActivitiesService` create and patch | `reservations` off: `bookable` absent means false; `bookable: true` is 404 `MODULE_OFF`. No existing row changes |
| `PublicSiteService.get` | Unchanged. The public hours stay |

### 7.4 Tests that keep it honest

**Inventory** (`test/utils/route-inventory.utils.ts`, `route-access-inventory.e2e-spec.ts`): `RouteEntry` gains `modules: ModuleRequirement`. New problems: `'no module tag'`, `'module tag without a required centre'`. Pinned: §7.2's must-stay-core list. Spec-local probes prove the checks fire, as the existing probes do.

**Sweep** (`test/centre/module-refusal.e2e-spec.ts`): for **every** route the inventory tags, built from the inventory, so a new route is covered with no change to the spec:
- A token by the route's access kind (`test-centre-admin` for staff, the customer for `signedIn`, a paired kiosk's token, none for public). Path parameters are a fixed uuid, and an empty body is sent, as guards run before pipes.
- With the module off (for `any`, every listed module off): 404, `code` `MODULE_OFF`.
- With the set all on: the answer is **not** `MODULE_OFF`, whatever else it is.
- Every `all` with two modules: refused with each one off alone.

## 8. Off state of everything in the background

**What must keep running, always:** money, retention and erasure. A job never checks a module to decide whether to do those.

| Job | Off behaviour | Why |
|---|---|---|
| `payments-work` | **Always runs**, whatever the set | Reconcile, refunds, documents |
| `comgate-ips-check` | Always (platform-wide) | |
| `customer-anonymise`, `account-erasure-finish` | **Always** | GDPR-2, erasure |
| `import-purge` | Always | Data migration §12 |
| `credit-expiry` | Always | A balance can't exist off (§5), so it finds nothing; a balance that slipped in the 60 s window still lapses by rule, with its warning |
| `notifications-send` | Always, with one skip below | |
| `booking-holds-expire`, `booking-complete` | Always | Nothing to do with Rezervace off, and they must finish anything left. `booking-complete` reads `effectiveCheckInMode`, so with Check-in off it closes as "Vypnuto" does |
| `booking-reminders` | **Skips** a centre with `reservations` off | No reminder for what isn't offered |
| `student-status-expiry` | **Skips** with `studentStatus` off | |
| `products-work` | Voucher preparation and attempt pruning always; **membership reminders skip** with `passes` off | A voucher sold before is someone's money |
| `staff-role-reconcile`, `web-hosts-ensure` | Always | Not module work |

**Mail queued before the switch.** A pure map in `notifications/`:

```ts
export const MAIL_STOPS_WHEN_OFF: Partial<Record<NotificationKind, CentreModuleEnum>> = {
  booking_reminder: CentreModuleEnum.RESERVATIONS,
  watch_slot_free: CentreModuleEnum.RESERVATIONS,
  student_status_expiry: CentreModuleEnum.STUDENT_STATUS,
  membership_expiry: CentreModuleEnum.PASSES,
}
```

The worker settles such a row `skipped` / `stale`. Every other kind goes: a receipt, a refund, a cancellation or a move states something that already happened, and `credit_expiry_warning` protects money.

**The data copy keeps old data.** `PERSONAL_DATA_STEPS` never reads the set. Every section is present, with old rows in it, whatever is off: GDPR-1 is about what the centre holds, not what it shows. The same holds for erasure blockers. `check-in`'s `attendance` section gains `activityName`, `passName`, `membershipName`; `entryToken` stays out. A spec with `reservations`, `passes` and `credit` all off (raw flag write) still finds the old rows in the copy.

**No mail offers a booking** at such a centre: `payment_receipt`'s `late` action (`bookAgain`) arises only for a booking's payment, so it can't fire; the QE checks Mailpit for a pass purchase and finds neither "Rezervovat" nor a `/book` link.

## 9. Web

Effective fidelity: **guided**. Blocking: tokens, typography, states, `t()`, touch targets. Copy in §11.

### 9.1 The one hook

`useCentreModules()` in `src/centre/useCentre.ts` returns `useCentre().modules`, from the boot script, so nothing flashes. Its test fixture default (`src/test/render.tsx`, `centreContext` mocks) is all on, so every existing test passes untouched.

`RequireModule` (`src/app/RequireModule.tsx`) takes `needs` and renders `NotFoundView` when not met, the "route that isn't there" of `RequireStaff`. Router wiring:

| Route | Needs |
|---|---|
| `BOOK_ROUTE`, `BOOK_ACTIVITY_ROUTE`, `CHECKOUT_START_ROUTE`, `CHECKOUT_ROUTE`, `BOOKING_CONFIRMED_ROUTE`, `MY_BOOKINGS_ROUTE`, `MY_BOOKING_ROUTE` | `reservations` |
| `WALLET_ROUTE` | `credit`, or a debt (§9.3) |
| `PASSES_ROUTE`, `PRODUCT_CHECKOUT_ROUTE` | `passes` or `vouchers` |
| `RECEPTION_CALENDAR_ROUTE`, `ADMIN_BOOKING_RULES_ROUTE`, `ADMIN_PRICE_LISTS_ROUTE` | `reservations` |
| `ADMIN_CREDIT_ROUTE` | `credit` |
| `ADMIN_PRODUCTS_HOME_ROUTE`, `ADMIN_PRODUCTS_ROUTE` | `passes` or `vouchers`; `productTab` hides what's off |
| `ADMIN_BENEFIT_CARDS_ROUTE` | `benefitCards` |
| `CHECK_IN_ROUTE` | `checkIn` |
| `SELF_CHECK_IN_ROUTE` | no gate; `MODULE_OFF` from the api shows the existing off state, as `SELF_CHECK_IN_OFF` does |

A direct link to a gated route gets `NotFoundView`. `ADMIN_RESOURCES_ROUTE`, `ADMIN_OPENING_HOURS_ROUTE`, `ADMIN_COMPANY_ROUTE` stay and hide their off parts (§9.5). `PAYMENT_RETURN_ROUTE` stays: a product's return lands there, and `OpenOutcome`, `PaidOutcome` hide their booking links.

**Queries:** a gated query is `enabled: false`, never a refused request. The QE spec listens for any `MODULE_OFF` response across a full walk and asserts zero. Known callers: `StaffNav` and `CheckInShell` (`useBookingRulesGet`), `ActivityCards`, `usePassesTab`, `PassesView`, `CreditRow`, `CardSale`, `CardActionRow`, `AnonymiseCustomerDialog`, `HoldingsSection`, `useProductSale`, `CheckInAction`, `BookingHistoryDialog`.

### 9.2 Public home with Rezervace off (G-CM5)

`PublicHomeView` swaps `ActivityCards` for `ProductCards`; identity above, photos and the rest below, unchanged:

- Heading **"Koupit"**. A tile per live product from `GET /site/public/products`, passes first, then memberships, in the `ActivityCards` tile grid and `activityTileLayout`. Vouchers follow if on.
- A tile: name, price, one caption line (`10 vstupů · platí 6 měsíců`, `Členství na měsíc`).
- A product sold online links to `PRODUCT_CHECKOUT_ROUTE`, which is `RequireSignIn`, so a guest signs in and lands there. A desk-only one has no link and reads "Koupíte na recepci".
- Nothing on sale: the section isn't there, as `ActivityCards` does with no activities.
- With `offers.documentGroup`, one caption under the tiles: "Studentský status ověříte na recepci." STU-1 says so; no card.
- No "Rezervovat" anywhere. The site's `TopNav` is what §9.3 says.

`offers.documentGroup` is added to the one offers statement: a non-archived `desk_verified` group with `validityKind document`, ANDed with `studentStatus`.

### 9.3 Customer navigation (G-CM6)

`useCustomerNavItems` follows the set:

| Item | Shown when | To |
|---|---|---|
| Rezervace, Moje rezervace | `reservations` | as today |
| Kredit | `credit`, or `reservations` with `wallet.debtMinor > 0` | `WALLET_ROUTE` |
| Permanentky | `credit` off, and `passes` or `vouchers` on | `PASSES_ROUTE` |
| Profil | always | as today |

Kredit on keeps the existing `WalletHeader` switch to Permanentky. `WalletHeader` draws the switch only when both sides exist. With Kredit off and a debt, `WalletView` shows only `DebtNotice` with its buttons, no balance; pay-by-credit is gone from `DebtButtons`.

`usePassesTab`: `holdings` query `enabled: (passes || vouchers) && !sellsPasses`, `shown` false when both off. `offers` already carry the module, so the rest holds.

**Profile:** with `reservations` off the reminder row goes (`reminderLeadHours` is meaningless). With `studentStatus` on and no status, a caption in the identity column: "Studentský status ověříte na recepci."

**Passes page with an entry code (G-CM7):** when `checkIn && passes && !reservations`, a card above the holdings: "Vstupní kód", a QR, one caption "Ukažte ho na recepci." It reads `POST /me/entry-code` once on mount; tapping enlarges in an `AppDialog`. Loading: a square skeleton. Failed: "Kód se nepodařilo načíst." with "Zkusit znovu". A customer with no profile doesn't get here (`RequireProfile`).

### 9.4 Staff navigation and landing (G-CM8)

`StaffNav` filters by the set:
- **Desk:** Kalendář needs `reservations`. Check-in needs `checkIn`; its label is **"Vstupy"** with Rezervace off and `ScanIcon` stays. Today's `useBookingRulesGet` read is `enabled: reservations && checkIn`, and "Vypnuto" hides it only then.
- **Admin:** Ceníky and Pravidla rezervací need `reservations`; Produkty needs `passes` or `vouchers`; Benefitní karty needs `benefitCards`. `nav.resources` reads "Sporty" with Rezervace off. Kredit settings need `credit`, and `CompanyView`'s payment section needs `onlinePayments`.

`STAFF_HOME_ROUTE` becomes `StaffHomeRedirect`: Rezervace on → calendar; off → `CHECK_IN_ROUTE`; both off → `CUSTOMERS_ROUTE`. `CheckInShell` swaps its calendar icon for the customers link when Rezervace is off, and hides "Samoobslužný check-in".

### 9.5 Sections inside shared screens

| Screen | With off |
|---|---|
| Customer card | `reservations` off: `UpcomingBookings`, `BookingHistoryDialog`, `LimitCard`, `TrustedPayLater`, `CheckInAction`, the desk-booking action. `credit` off: `CreditRow`, `CreditDrawer`. `passes` and `vouchers` off: `HoldingsSection`, `CardSale`. `studentStatus` off: `GroupsList` hides document groups' grant |
| `ResourcesView` | `reservations` off: the sports list only, no courts, no add-ons, no "Rezervuje se" (G-V12's Sauna editor without its switch) |
| `OpeningHoursView` | Closures tab needs `reservations` |
| `ProductsView` | Tabs by kind and module; discount codes need `vouchers` |
| `CustomerGroupsView` | `studentStatus` off: no document option |
| `CreateRefundDialog`, payment dialogs, `SellProductDialog` | Tenders follow `credit`, `vouchers`. Target credit needs `credit` |
| Checkout, `MyBookingsView`, `BookingDetailView` | Methods come from `paymentMethods`, already effective |
| `MyPaymentsView`, `OrderConfirmation`, `PaidOutcome`, `OpenOutcome`, `DeleteAccountBlockers` | Links to bookings need `reservations` |

### 9.6 Entry desk (G-CM8 to G-CM13)

`CHECK_IN_ROUTE`'s page picks: Rezervace on → `CheckInView` unchanged; off → `EntryDeskView` in `features/check-in/entries/`, same `Columns` composition:

- **Left:** `QrScanner` with caption "Namiřte kameru na vstupní kód zákazníka"; `CustomerSearchField` with `allowNew` on, "Bez kódu: jméno nebo telefon…"; **today's list** beneath.
- **Right, or the existing sheet on a phone:** `EntryPanel`.

`useDeskScanner` feeds it too. Scanner pause follows the same rule as `scannerPaused`.

**`EntryPanel` states:**

| State | Shows | Actions |
|---|---|---|
| idle (desktop) | Nothing but the empty panel of `CheckInPanel` | |
| `entered`, pass | `StateIcon` success. Name. "Odečten 1 vstup: {{pass}} · {{activity}}". "Zbývá {{remaining}} z {{granted}}" (`NumberGlide`). Student note if any | "Vrátit vstup" (text button) |
| `entered`, membership | Name. "Členství {{name}} platí do {{date}}." | "Vrátit vstup" |
| `choose` | Name. Student note. **Dropdown** "Odečíst z" with what can be taken, each with remaining and end date, preselected. `blocked`: a caution notice | Primary "Odečíst vstup", or "Zapsat vstup" for a membership |
| `already_today` | Name. "Dnes už má zapsaný vstup ve {{time}}." | Dropdown and "Odečíst další vstup" (secondary); "Zavřít" |
| `nothing` | Name. "Nemá platnou permanentku ani členství." `endedPassName`: "Permanentka {{pass}} skončila {{date}}." | Primary "Prodat vstup" opens `SellProductDialog` for this profile; on success the web calls `arrive` by `customerProfileId` and, when that answers one option, takes it with `POST /reception/entries`, since the person sold an entry is walking in |
| unknown code | Existing `unknown` copy with "Bez kódu" search | |
| loading | `CheckInPanel`'s skeleton | |
| undone | "Vstup vrácen." and the remaining figure | |
| refused undo | The api's `ENTRY_NOT_UNDOABLE` as a caption: "Vstup z jiného dne může opravit správce." | |

A new `clientRequestId` for each read and each confirm; the panel keeps it across retries of one action. Name text only, XC-19.

**Today's list** (G-CM13): `ListSurface` rows: time, name, caption "{{pass}} · {{activity}} · zbývá {{n}}" or "Členství {{name}}", `Vrátit` while undoable. It refetches every 30 s and on focus, as arrivals do, and after each write. Heading "Dnes" with an inline count, `Dnes · 14`; no KPI tile. Empty: `EmptyBlock` "Dnes zatím nikdo." Loading: `SKELETON_ROWS`. Error: "Seznam se nepodařilo načíst." with retry. Over 100: a caption "a dalších {{n}}".

### 9.7 A switch under an open tab

`QueryCache` and `MutationCache` `onError` in `src/app/providers.tsx`: a `MODULE_OFF` answer reloads the page once, guarded by a `sessionStorage` timestamp (try/catch, 60 s, as the resolver's TTL). The fresh boot script hides what is gone. Without storage it does nothing; the screen shows its own error. A mid-checkout customer hits the same refusal, which §5 makes very rare.

### 9.8 Console (G-CM1 to G-CM4)

`CentreRowMenu` gains "Moduly", above Export, enabled for every status. `CentresTable`'s name cell caption gains "Vypnuto: Rezervace, Kredit" when anything is off (`modulesOff`), through `centreMeta`.

`CentreModulesDialog`: `AppDialog`, title "Moduly centra", note the centre's name, a `ListSurface` of eight rows in §3's order: name, `ToggleSwitch`, per-field autosave with `useFieldAutosave`, loader → check, X with a tooltip on a failure (owner's rule). No save button. No explainer card.

- **Disabled switch:** rule 1 or 2 would break: one caption line under the name. Reachable by keyboard, with `aria-describedby`.
- **Refusal:** the switch springs back, and under the row, not in a toast: "Nejde vypnout: 3 nadcházející rezervace, 1 neuzavřená rezervace." It stays until the next action on that row. No dead-end dialog: reopening recomputes.
- **Off with something live** (the race): "Vypnuto, ale: 1 nadcházející rezervace."
- **Loading:** eight row skeletons. **Failed read:** "Moduly se nepodařilo načíst." with retry.
- Touch targets ≥ 44 px; `ToggleSwitch` already is.

## 10. API contract

All `Access.*` and `Needs.*` as §7. New code values in `ErrorCodeEnum`: `MODULE_OFF`, `MODULE_LIVE`, `MODULE_NEEDS`, `MODULE_CORE_REQUIRED`, `ENTRY_NOT_UNDOABLE`.

| Route | Access | Needs | Body / query | Answer | Errors |
|---|---|---|---|---|---|
| `GET /platform/centres/:centreId/modules` | platformAdmin | core | | 200 `PlatformCentreModulesDto` | 403 no 2FA, 404 |
| `PUT /platform/centres/:centreId/modules/:module` | platformAdmin | core | `{ enabled: boolean }` | 200 `PlatformCentreModulesDto` | 400 unknown module or whitelist, 403, 404, 409 `MODULE_LIVE`, `MODULE_NEEDS`, `MODULE_CORE_REQUIRED` |
| `GET /centre-context`, `.js` | public | core | | `CentreContextDto` + `modules`, `offers.documentGroup` | as today |
| `GET /site/public/products` | public | `any(passes, vouchers)` | | 200 `PublicProductDto[]`; `Vary`, `Cache-Control` as `GET /site/public` | 404 |
| `POST /me/entry-code` | signedIn | `all(checkIn, passes)` | | 200 `{ token: string }`, `no-store` | 404 no profile here |
| `POST /reception/entries/arrive` | staff reception | `all(checkIn, passes)` | `{ qr } \| { customerProfileId }`, `clientRequestId` uuid | 200 `EntryViewDto` | 400, 404, `no-store` |
| `POST /reception/entries` | staff reception | same | `EntryTakeDto` | 200 `EntryViewDto` | 400, 404, 409 `PASS_NOT_APPLICABLE`, `HOLDING_VOID`, `CONFLICT` |
| `POST /reception/entries/:entryId/undo` | staff reception | same | | 200 `EntryViewDto` | 404, 409 `ENTRY_NOT_UNDOABLE` |
| `GET /reception/entries` | staff reception | same | | 200 `TodayEntriesDto`, `no-store` | |

No role change, so no Keycloak coordination. `PUT` is single-module, so autosave has one writer per switch.

```ts
class CentreModulesDto { reservations; passes; vouchers; credit; onlinePayments; studentStatus; benefitCards; checkIn: boolean }
// CentreOffersDto gains: documentGroup: boolean
// PlatformCentreDto gains: modulesOff: CentreModuleEnum[]

class PlatformCentreModuleDto {
  module: CentreModuleEnum; enabled: boolean
  /** Rule 2's parents that are off, or rule 1's other half: why it can't go on or off now; empty when free. */
  blockedBy: CentreModuleEnum[]
  blockReason: 'needs' | 'needed_by' | 'core' | null
  live: { kind: ModuleLiveKindEnum; count: number | null }[]
}
class PlatformCentreModulesDto { modules: PlatformCentreModuleDto[] } // always eight, in §3's order

class PublicProductDto { id; kind: ProductKindEnum; name /* raw, XC-19 */; priceMinor; validityMonths; validUntilDate; periodMonths;
  items: { activityName: string; uses: number }[]; onlinePurchase: boolean /* soldOnline && onlinePayments */ }

class EntryOptionDto { kind: 'pass' | 'membership'; passId: string|null; allowanceId: string|null; membershipId: string|null;
  name: string; activityName: string|null; available: number|null; granted: number|null; validUntil: string|null }

class EntryViewDto {
  outcome: 'entered' | 'choose' | 'already_today' | 'nothing' | 'undone'
  customerProfileId: string; firstName: string; lastName: string; blocked: boolean
  options: EntryOptionDto[]        // in §6.1's order
  entry: EntryRowDto | null        // entered, undone
  lastEntryAt: string | null       // already_today
  endedPassName: string | null; endedOn: string | null   // nothing
  notes: { kind: 'document_valid' | 'document_expired' | 'document_unverified'; groupName: string; date: string|null }[]
}
class EntryRowDto { id; at: string; customerProfileId; firstName; lastName; passName: string|null; activityName: string|null;
  membershipName: string|null; remaining: number|null; granted: number|null; via: 'scan'|'manual'; undoable: boolean }
class TodayEntriesDto { date: string; entries: EntryRowDto[]; total: number }

class EntryArriveDto { qr?: string /* @Matches QR_TOKEN */; customerProfileId?: string; clientRequestId: string } // exactly one of the first two: 400
class EntryTakeDto { customerProfileId: string; passId?: string; allowanceId?: string; membershipId?: string;
  via: 'scan'|'manual'; clientRequestId: string } // pass and allowance together, or membership: 400
```

The QR travels in the body only and never enters a URL or a log (as the booking's). The web regenerates its client after every api task (`npm run generate-api`), and `api/openapi.json` moves in the same commit.

## 11. Copy

Through `t()`, exact text, gender neutral, promising only what the system does. Czech plurals `_one`, `_few`, `_many`.

| Key | cs | en |
|---|---|---|
| `errors.MODULE_OFF` | Tohle v tomto centru není k dispozici. | This isn't available at this centre. |
| `platform.centres.menu.modules` | Moduly | Modules |
| `platform.centres.modules.title` | Moduly centra | Centre modules |
| `platform.centres.modules.off` | Vypnuto: {{names}} | Off: {{names}} |
| `platform.modules.reservations` | Rezervace | Reservations |
| `platform.modules.passes` | Permanentky a členství | Passes and memberships |
| `platform.modules.vouchers` | Poukazy a slevové kódy | Vouchers and discount codes |
| `platform.modules.credit` | Kredit | Credit |
| `platform.modules.onlinePayments` | Online platby | Online payments |
| `platform.modules.studentStatus` | Studentský status | Student status |
| `platform.modules.benefitCards` | Benefitní karty | Benefit cards |
| `platform.modules.checkIn` | Check-in | Check-in |
| `…modules.needs` | Vyžaduje {{names}}. | Needs {{names}}. |
| `…modules.neededBy` | Nejdřív vypněte {{names}}. | Turn {{names}} off first. |
| `…modules.core` | Rezervace, nebo Permanentky a členství musí zůstat zapnuté. | Reservations, or Passes and memberships, must stay on. |
| `…modules.refused` | Nejde vypnout: {{items}}. | Can't be turned off: {{items}}. |
| `…modules.liveWhileOff` | Vypnuto, ale: {{items}}. | Off, but: {{items}}. |
| `…modules.loadError` | Moduly se nepodařilo načíst. | The modules couldn't be loaded. |
| `…live.upcoming_bookings` | {{count}} nadcházející rezervace / {{count}} nadcházející rezervace / {{count}} nadcházejících rezervací | {{count}} upcoming booking(s) |
| `…live.open_bookings` | {{count}} neuzavřená rezervace / neuzavřené rezervace / neuzavřených rezervací | {{count}} unclosed booking(s) |
| `…live.unpaid_items` | {{count}} neuhrazená položka / neuhrazené položky / neuhrazených položek | {{count}} unpaid item(s) |
| `…live.live_passes` | {{count}} permanentka se zbývajícími vstupy / permanentky se zbývajícími vstupy / permanentek se zbývajícími vstupy | {{count}} pass(es) with uses left |
| `…live.live_memberships` | {{count}} platné členství / platná členství / platných členství | {{count}} valid membership(s) |
| `…live.live_vouchers` | {{count}} poukaz se zůstatkem / poukazy se zůstatkem / poukazů se zůstatkem | {{count}} voucher(s) with a balance |
| `…live.credit_balances` | {{count}} zákazník s kreditem / zákazníci s kreditem / zákazníků s kreditem | {{count}} customer(s) with credit |
| `…live.refund_to_credit` | storna vrací peníze na kredit | cancellations refund to credit |
| `…live.live_payments` | {{count}} rozpracovaná online platba / rozpracované online platby / rozpracovaných online plateb | {{count}} online payment(s) in progress |
| `…live.live_refunds` | {{count}} rozpracované vrácení / rozpracovaná vrácení / rozpracovaných vrácení | {{count}} refund(s) in progress |
| `…live.unconfirmed_cards` | {{count}} nepotvrzená benefitní karta / nepotvrzené benefitní karty / nepotvrzených benefitních karet | {{count}} unconfirmed benefit card(s) |
| `publicHome.products.title` | Koupit | Buy |
| `publicHome.products.uses` | {{count}} vstup / {{count}} vstupy / {{count}} vstupů | {{count}} entry / entries |
| `publicHome.products.validity` | platí {{count}} měsíc / měsíce / měsíců | valid for {{count}} month(s) |
| `publicHome.products.membership` | Členství na {{count}} měsíc / měsíce / měsíců | Membership for {{count}} month(s) |
| `publicHome.products.atDesk` | Koupíte na recepci | Buy at reception |
| `publicHome.student` | Studentský status ověříte na recepci. | Student status is verified at reception. |
| `nav.passes` | Permanentky | Passes |
| `nav.entries` | Vstupy | Entries |
| `nav.activities` | Sporty | Sports |
| `entries.code.title` | Vstupní kód | Entry code |
| `entries.code.caption` | Ukažte ho na recepci. | Show it at reception. |
| `entries.code.loadError` | Kód se nepodařilo načíst. | The code couldn't be loaded. |
| `entries.code.retry` | Zkusit znovu | Try again |
| `entries.desk.title` | Vstupy | Entries |
| `entries.desk.scanCaption` | Namiřte kameru na vstupní kód zákazníka | Point the camera at the customer's entry code |
| `entries.desk.search` | Bez kódu: jméno nebo telefon… | No code: name or phone… |
| `entries.panel.taken` | Odečten 1 vstup: {{pass}} · {{activity}} | 1 entry taken: {{pass}} · {{activity}} |
| `entries.panel.left` | Zbývá {{remaining}} z {{granted}} | {{remaining}} of {{granted}} left |
| `entries.panel.membership` | Členství {{name}} platí do {{date}}. | Membership {{name}} is valid until {{date}}. |
| `entries.panel.from` | Odečíst z | Take from |
| `entries.panel.take` | Odečíst vstup | Take entry |
| `entries.panel.record` | Zapsat vstup | Record entry |
| `entries.panel.already` | Dnes už má zapsaný vstup ve {{time}}. | Already has an entry today at {{time}}. |
| `entries.panel.takeAnother` | Odečíst další vstup | Take another entry |
| `entries.panel.close` | Zavřít | Close |
| `entries.panel.nothing` | Nemá platnou permanentku ani členství. | Has no valid pass or membership. |
| `entries.panel.ended` | Permanentka {{pass}} skončila {{date}}. | Pass {{pass}} ended on {{date}}. |
| `entries.panel.sell` | Prodat vstup | Sell an entry |
| `entries.panel.undo` | Vrátit vstup | Return entry |
| `entries.panel.undone` | Vstup vrácen. | Entry returned. |
| `entries.panel.undoRefused` | Vstup z jiného dne může opravit správce. | An entry from another day can be corrected by an admin. |
| `entries.panel.blocked` | Tento zákazník je zablokovaný. | This customer is blocked. |
| `entries.today.title` | Dnes · {{count}} | Today · {{count}} |
| `entries.today.empty` | Dnes zatím nikdo. | No one yet today. |
| `entries.today.loadError` | Seznam se nepodařilo načíst. | The list couldn't be loaded. |
| `entries.today.more` | a dalších {{count}} | and {{count}} more |
| `entries.today.undo` | Vrátit | Return |

The import report's copy is in §12. Entry notes reuse `checkIn` keys for the document reasons.

## 12. Import

The import is a CLI over staging with no route, so the guard never touches it. The refusal has to come from `check`, in the report, naming the module.

**`check` reads the batch centre's set and adds three codes** to `FILE_RULES` (`src/import/check/`), with messages in `src/import/report/messages.ts`:

| Code | Severity | cs | en |
|---|---|---|---|
| `MODULE_OFF_LIVE` | blocker | Modul {module} je v tomto centru vypnutý, ale tyto řádky jsou živé. Zapněte ho v konzoli, nebo je vyřešte ve starém systému. | Module {module} is off at this centre, but these rows are live. Turn it on in the console, or settle them in the old system. |
| `MODULE_OFF_HISTORY` | warning | Modul {module} je vypnutý. Řádky se přenesou, ale nebudou vidět, dokud ho nezapnete. Zákazník je najde ve své kopii dat. | Module {module} is off. These rows will move, but won't show until it is turned on. The customer finds them in their data copy. |
| `MODULE_OFF_CONFIG` | warning | Modul {module} je vypnutý. Nastavení se přenese a zůstane skryté. | Module {module} is off. These settings will move and stay hidden. |

| File | Module | Blocker when | Otherwise |
|---|---|---|---|
| `bookings.csv` | `reservations` | status `upcoming`, or `played` with `paid_amount` short of `amount` | history warning |
| `passes.csv` | `passes` | `uses_remaining > 0` and not ended | history warning |
| `memberships.csv` | `passes` | not ended | history warning |
| `gift_vouchers.csv` | `vouchers` | `remaining_value > 0` and not ended | history warning |
| `credit_balances.csv` | `credit` | `balance > 0` | none |
| `debts.csv` | `reservations` | every row | none. A debt comes from a booking; §5 says Rezervace can't be off over one |
| `products.csv` | by `kind` | never | config warning |
| `discount_codes.csv` | `vouchers` | never | config warning |
| `benefit_providers.csv` | `benefitCards` | never | config warning |
| `resources.csv`, `add_ons.csv`, `closures.csv`, `price_lists.csv` | `reservations` | never | config warning |
| `group_memberships.csv` into a document group | `studentStatus` | never | history warning |
| `visits.csv`, `customers.csv`, `consents.csv`, `customer_notes.csv`, `opening_*`, `company.csv`, `number_series.csv`, `centre_settings.csv`, `activities.csv`, `past_payments.csv`, `billing_documents.csv`, `customer_groups.csv` | none | never | none |

An open-money row is never a skip, as the migration design says.

**The check stamps the set.** `CheckCounts` gains `modulesOff: CentreModuleEnum[]`. `assertCommittable` gains `modulesOff` and refuses `MODULES_CHANGED`: "Moduly centra se od kontroly změnily. Spusťte check znovu." / "The centre's modules changed since the check. Run check again."

**Sheet 6 "Po spuštění"** gains one line per off module with rows, so the centre isn't surprised.

**The other direction:** an operator who imports with everything on and then tries to switch off meets §5, where imported rows count like any other (`opening_balance` uses, opening credit, imported future bookings). `imported_history` bookings don't.

**`golive`:** when data migration's `golive` is built, its gate adds "no live item in an off module", through §5's readers. It is `not_built` today, so this amends data migration §8.6 and that task picks it up. Same gate shape; no work here beyond the export of a `moduleLiveOf(centreId)` function.

`bookable` on `activities.csv` is untouched: the effective read of decision 16 covers it.

## 13. Seed

New centre in `prisma/seed/centres.seed.ts`, by fixed ids, idempotent, in its own seed file `prisma/seed/stena.seed.ts`, so no existing centre's rows change and their pinned counts hold:

- **`stena`**, "Boulder Stěna", id `a1b2c3d4-0000-4000-8000-000000000006`, CZK, cs, Europe/Prague, active. **Modules:** `reservations` false, `vouchers` false, `credit` false, `benefitCards` false; `passes`, `onlinePayments`, `studentStatus`, `checkIn` true.
- **Activities:** "Bouldering" and "Lezení na laně", preset `climbing`, `bookable` false. No resources, no price lists.
- **Products:** "10 vstupů" (pass, 10× Bouldering, 1 900 Kč, 6 months, sold online and at desk); "1 vstup" (pass, 1× Bouldering, 220 Kč, no limit, **desk only**); "Měsíční členství" (membership, 1 month, 1 490 Kč).
- **People:** `test-reception`, `test-centre-admin`, `test-customer` get memberships here. `test-customer` holds "10 vstupů" with **7 of 10 left** (3 `desk_visit` uses with their postings, through the seeding helpers of `products.seed.ts`), and a verified student status until a date in the seed's future. A second profile, `Hana Nová`, holds both a pass ending soon and "Měsíční členství", for the dropdown. A third has only an ended pass, for `nothing`.
- **Today's list:** two earlier entries today for seeded profiles, written relative to the seed's `now`.
- **Money:** `centre_company`, default number series, and a test-mode gateway account, as `jih` has, through `payments.seed.ts`' helper, for an online purchase.
- **Hosts:** `keycloak/realm-export.json` gains `stena` beside `vychod`; `web-hosts-ensure` adds them to a running realm.

Every other centre keeps every module on. Specs that pin the centres (`platform/centres`, `tenancy-invariants`, `suspended-centre`, `centre-context`, `centre-offers`, `pricing-constraints`, and `booking.seed`'s `seedJihRules`) move from five to six, each still exact. `docs/testing-guide.md` gains `http://stena.localhost:4173`.

## 14. Gap mockups

A **scoped manual edit** of `docs/html/files/mockups.html`, not a regeneration, the first web task. Existing frames aren't redrawn. Each frame carries `data-gap-block="centre-modules"` and a `G-CM` label, in the file's own classes, phone and desktop where the screen has both, both themes where colour carries meaning.

| Frame | Anchor | Shows |
|---|---|---|
| G-CM1 | `screen-platform-centres` | ⋯ menu with Moduly; a row caption "Vypnuto: Rezervace, Kredit" |
| G-CM2 | same | Moduly centra: all on; one saving; one saved; a failure with X |
| G-CM3 | same | A refusal under Rezervace naming live items; "Vypnuto, ale: …" |
| G-CM4 | same | Benefitní karty disabled with "Vyžaduje Rezervace a Check-in."; Check-in with "Nejdřív vypněte Benefitní karty."; both core rows |
| G-CM5 | `screen-public-home` | Rezervace off, guest: Koupit tiles, a desk-only tile, the student caption; phone and desktop; loading |
| G-CM6 | `screen-customer-nav` | Tab bar and top bar with Rezervace off; with Kredit on, and with it off |
| G-CM7 | `screen-account-passes` | The entry-code card and its enlarged dialog; loading; failed |
| G-CM8 | `screen-reception-check-in` | The desk with Rezervace off: scanner, search, today's list; staff nav with Vstupy and no Kalendář |
| G-CM9 | same | Entered from a pass, with undo; entered by membership; undone |
| G-CM10 | same | Several things to take: the dropdown closed and open; blocked notice |
| G-CM11 | same | Already today |
| G-CM12 | same | Nothing to take with "Prodat vstup"; with an ended pass |
| G-CM13 | same | Today's list: rows, empty, loading, error, "a dalších" |
| G-CM14 | `screen-admin-customers`, `screen-admin-resources` | Customer card with no booking sections; the sports list with no courts |

## 15. Boundaries (`api/.dependency-cruiser.cjs`)

| Rule | From | To |
|---|---|---|
| `centre-modules-pure` | `^src/tenancy/centre-modules\.ts$` | `^(src/(?!tenancy/centre-modules)\|node_modules/@nestjs)` |
| `module-live-sources-only` | `^src/platform/centres/` | `^src/(booking\|products\|payments\|sales\|benefit-cards)/` except `module-live.port.ts`, so the readers come in through the one binding |
| `entries-through-check-in-pure` | `^src/products/entries/` | `^src/booking/` except `check-in/reason-rules\.ts` |

`MODULE_LIVE_SOURCES` follows the reason-sources pattern: an ordered array behind a token, bound once in `src/platform/centres/module-live.module.ts`; each domain's class lives with its domain, with its definition from §5.

## 16. Security test plan

- **401:** every new route without a token, except the public read.
- **403:** `test-centre-admin` and `test-reception` on both platform module routes on the platform host: the unknown-route 404 (`Access.platformAdmin` off that host, or no role); a platform admin with no 2FA: 403 `TWO_FACTOR_REQUIRED`; a customer on the entry routes: the unknown-route 404 (XC-3).
- **No centre-admin path:** no route under a centre host writes the flags; `bts_app` cannot `UPDATE centre` (existing invariant, extended to name the columns).
- **Whitelist 400:** an unknown field on `PUT`; a non-boolean `enabled`; an unknown `:module`; `qr` and `customerProfileId` both; neither; `passId` without `allowanceId`; a `qr` of the wrong shape.
- **XC-3:** another centre's entry code at this desk: 404. Another centre's `entryId`, pass, allowance or membership: 404.
- **Module refusal:** the sweep (§7.4) with order-of-answers cases: no token on an off module's route 401, not `MODULE_OFF`; a customer on an off staff route the unknown-route 404; `prelive` guest 503; `prelive` staff `MODULE_OFF`; support reader on `GET /customers/:id/bookings` with Rezervace off `MODULE_OFF`; suspended 503.
- **Must-stay-core:** Comgate's notify with every module off still settles a payment.
- **DB:** both module CHECKs refuse a raw write; `checkin_attendance_entry` refuses each of its three shapes.
- **Personal data:** the platform route's answer holds no name (a canary over a live-item answer); `entry_token` not in the copy and null after erasure; the token not in logs (canary on `POST /reception/entries/arrive`); public products hold no person.
- **Money:** a pass entry and its undo balance the ledger; a double tap writes one; two concurrent scans write one.
- **XC-19:** a product named `<script>` on the public tiles and in the dropdown as text.

## 17. Rollout and acceptance

| Deliverable | Risk | Real-runtime evidence |
|---|---|---|
| Schema, CHECKs, boot data | high | `\d centre`; a raw `UPDATE` refused; `curl /centre-context.js` on `jih` all on, then a flag off, `racketSport` false |
| Guard, tags | high | `curl` as `test-reception` on `GET /reception/calendar/day` on `stena`: 404 `MODULE_OFF`; on `jih`: 200; no token: 401 |
| Service gates | high | `curl` `POST /reception/payments` tender credit with Kredit off; the draw of a bookable allowance with Rezervace off |
| Console routes | high | `curl` as `test-platform-admin` `PUT` on `jih` Rezervace: 409 naming counts; on a clean centre: 200, back on: 200, data untouched |
| Jobs, mail | high | Tasks run on the stack: reminders, student expiry skip `stena`; `payments-work` and `customer-anonymise` still process it; the data copy keeps old rows |
| Entry | high | `curl` scan: 7 → 6 left; a second scan `already_today`; undo: 7; ledger balanced |
| Public products, code | medium | `curl` both on `stena`; `POST /me/entry-code` twice, same token |
| Seed | medium | `npm run seed` twice; counts per centre unchanged |
| Import | high | `stage`, `check`, `commit` with a fixture on `stena`: blocker, warning, `MODULES_CHANGED` |
| Screens | medium | Playwright through real login on `stena` and `jih`, phone and desktop, both themes |
| Entry desk | high | Playwright as `test-reception` on `stena` with a real scan fed by the desk scanner path |

No env vars, no secrets. Web and api ship together. The all-on path changes nothing a customer can see: the existing browser suite passes untouched, and that's an acceptance line.

## 18. ADR drafts

Numbered at landing by `/wiki-sync`.

- **ADR-A: A centre's modules are eight flags on its row.** Eight `boolean NOT NULL DEFAULT true` columns on `centre`, written only from the platform console, read by `CentreResolver`, cached with the centre for 60 s, and exposed in the boot script. *Why:* no extra query, no RLS exception, no backfill, and a tier can write them later. *Rejected:* a 1:1 table, a row per module, an enum array.
- **ADR-B: One guard, one tag on every route, and a route without a tag fails a spec.** `CentreModuleGuard` is the fifth global guard, after `AccessGuard`; `Needs.core | all | any`. A refused route is 404 `MODULE_OFF`; no one bypasses it. A data-driven sweep over the route inventory checks every tagged route. *Why:* deny by default's own shape, and a new route can't forget. *Rejected:* checks in services alone; 403, 409, 503.
- **ADR-C: Off hides and refuses; it never writes.** Switching off refuses with `MODULE_LIVE`, naming each live item and its count, read by each domain's own source; no cascade. Off reads through effective values (`effectiveCheckInMode`, `effectivePaymentMethods`, the effective `bookable`) and leaves every stored setting. *Why:* switching on restores everything by construction. *Rejected:* a cascade; hiding with money still live.
- **ADR-D: Money, retention and erasure never ask the module set.** `payments-work`, `credit-expiry`, the anonymise and erasure jobs, the data copy, and the Comgate push run whatever is off. Only reminders stop. *Why:* those duties don't end when a screen does.
- **ADR-E: Entry with no booking is a scan of a per-customer code, at the desk.** `CustomerProfile.entryToken`; one thing to take is taken at once, with an undo; anything else asks, with a dropdown; a membership records attendance and draws nothing; an entry is `Attendance` with `bookingId` null. Not at a tablet. A single entry is a 1× pass, no new entity. *Why:* the owner's flow, and a screenshot of a code must not move money unattended. *Rejected:* a code per pass, an anonymous ticket, a kiosk.
- **ADR-F: An import says what a module set does to it.** `MODULE_OFF_LIVE` blocks; history and configuration warn; the set is stamped on the check, and a change refuses `commit`. *Why:* the CLI is under no guard, and a silent load would hide money.

## 19. Spec ids and wiki points

**To promote in `docs/spec.md` (plan T1, §4.18 "Centre modules (MOD)"):**
- **MOD-1 (after P3)** The platform operator sets which modules a centre has: Rezervace, Permanentky a členství, Poukazy a slevové kódy, Kredit, Online platby, Studentský status, Benefitní karty, Check-in. All on by default. Centre admins have no switches and don't see what is off.
- **MOD-2 (after P3)** Rezervace or Permanentky stays on; Benefitní karty need Rezervace and Check-in. Everything else stands alone.
- **MOD-3 (after P3)** A switched-off module disappears from every screen and the api refuses its routes, including public ones.
- **MOD-4 (after P3)** Switching off refuses while something is live, and says what: upcoming and unclosed bookings, unpaid items, unspent passes, valid memberships, voucher and credit balances, payments and refunds in progress, unconfirmed benefit cards. Switching on restores everything.
- **MOD-5 (after P3)** Money, retention and erasure run whatever is off; a customer's data copy keeps old data.
- **CHK-5 (after P3)** With Rezervace off, a customer shows an entry code; reception's scan takes one entry off a pass, or records a valid membership. Several options: reception picks from a dropdown. A second entry the same day asks first. Reception can undo it the same day. Not available at a self check-in tablet.
- **PAS-2 amendment:** with Rezervace off, every service of a pass is drawn at the desk.

**Amendments to earlier designs:** data migration §8.6's gate (§12 here); sport presets §12 is fulfilled by decision 25.

**Wiki points for `/wiki-sync`:** the card's open questions closed by §2 to §6; `Status`, `API surface`, LOCKED plan link; glossary "module", "entry code", "entry with no booking"; the six ADRs; `dev-environment.md` gains `stena`; `.wiki/INDEX.md` status; `patterns.md`: "`Needs.*` on every route" and "effective value, never a rewrite".
