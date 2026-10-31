# Credit and deposits — design (2026-10-31)

Card: `.wiki/features/credit.md`. Effective fidelity: **strict** (card `inherit`, CLAUDE.md `VISUAL_FIDELITY: strict`). ERD: `docs/erd.md` (Approved 2026-10-29), diagram 4 and `CentreSettings`. Designs this one builds on and never redesigns: `2026-10-31-payments-design.md` ("payments §n", plan decisions "P1"–"P17"), `2026-10-30-customer-booking-design.md` ("booking §n"), `2026-10-31-customer-data-gdpr-design.md` ("GDPR §n"), `2026-10-31-data-migration-design.md` ("migration §n"), `2026-10-31-notifications-design.md` ("notifications §n").

**The money core is already on main.** `customer_credit`, `credit_top_up`, `credit_spend`, `credit_expiry`, `credit_payout`, `credit_breakage`, the zero-sum and not-below-zero triggers, `creditBalance` on the port and `credit_spend` as a settled kind all landed with Payments T0 and T1. This card adds the ways money gets in and out, the rules around them, and the screens.

**Nobody is contacted.** Everything runs on the local Comgate simulator (payments §2.9). No question needs the owner (§15). Legal and tax points are questions with a safe default in §16; they block going live, not building.

## 1. Intent, goals, non-goals

**Intent.** A customer sees what they have at this centre, tops it up by phone in a few taps, and pays with it, wholly or in part. Reception tops up and spends at the desk. The balance is always the sum of its entries, and every entry says why it is there.

**In scope**
- **CRD-1** Online and desk top-ups, presets, custom amount within a range.
- **CRD-2** Credit pays bookings, add-ons and fees, fully or partly. Passes get the same path with their card (§8.6).
- **CRD-3** One balance per profile, per centre. Already true by construction; tests pin it.
- **CRD-5** Expiry by the centre's rule with an e-mail 30 days before; payout as the centre's setting.
- **CRD-6, XC-10** The wallet: balance and entries.
- **BKG-6** Credit becomes spendable, so the default refund target means something. Money paid from credit returns to credit.
- **BKG-7** The deposit can be topped up and is held while the limit applies.
- **BKG-13** Paying a debt from credit draws only what is there; the rest stays a debt.
- **Bound by other cards:** `onlineBlocked` on online top-ups, the erasure blocker (GDPR §7.1, payments §7.4), expiry from `as_of` (migration §15).

**Out of scope**
- **CRD-4** Top-up bonus (P8, owner).
- A manual "add credit" or "edit balance" for staff. Free credit is what the owner ruled out, and a balance is never edited. The only staff writes are a top-up that takes money, a refund, a payout and the restore of an expiry.
- Automatic drawing of a fee from credit (§2.6, Q5).
- Partial payout (§2.7).
- Credit shared across centres, or across family members (XC-25 keeps the seam: the account hangs on the profile).

## 2. Domain model

### 2.1 Four decisions everything else follows from

1. **Spending credit is a `Payment` with `Tender.credit`.** Payments §7.9 already reads this way. The alternative, a bare `credit_spend` transaction with no row, would need its own parts, its own receipt path, its own replay key, its own refund walk and its own daily line. As a `Payment` it gets all of them: `PaymentPart`, allocation, `clientRequestId`, receipt, invoice, `syncPaid`, "Moje platby". The one difference is the debit: `settle` debits `customer_credit` and writes kind `credit_spend`, not `payment`. This amends the ERD's "one sum of outside money": a `Payment` is one sum by one tender, outside money or credit drawn (Choice 98).
2. **A top-up and a payout are orders.** ERD Choice 4 says every sale is an order, "including credit top-ups", and `OrderLineKind.credit_top_up` has been waiting for it. The migration design already creates orders with no booking, so nothing assumes a booking. A top-up gets a receipt, an invoice, a return page and a line in the daily summary from the existing machinery. A payout is the mirror image: a `Refund` on a `credit_payout` order, so the credit note, the drawer's `cashOut`, the "Vrácení" list, the mail and the audit line need nothing new (§2.7).
3. **A live gateway payment reserves credit by a column, not by a posting.** See §2.4.
4. **One lock for everything that takes credit down.** `CreditService.lock(tx, profileId)` is `SELECT … FOR UPDATE` on the profile's `customer_credit` account, taken after any order locks. Without it a stale balance read would pass the `version` check, then trip the deferred trigger at COMMIT: a 500 instead of a clean refusal, and on PGlite a silent rollback (T0's finding).

### 2.2 What a balance means

| Read | Definition | Where |
|---|---|---|
| `creditBalance(profile)` | −Σ the account. **Exists.** | port |
| `creditAvailable(profile)` (new) | balance − Σ `creditReservedMinor` of the profile's live gateway payments (§2.4) | port |
| `creditBalancesOf(profileIds)` (new) | balances in one read, for list rows and panels | port |
| `spendableOnline` | available − deposit, when the BKG-7 limit applies; never below 0 (§2.5) | booking, because only booking knows the strikes |

The not-below-zero trigger stays the guarantee. Every service check above it exists so that the customer gets a clean 409.

Booking and the customer desk read these through `SETTLEMENT`. Nothing outside `src/sales` reads the ledger.

### 2.3 Top-up (CRD-1)

**Amount rule** (`credit-rules.ts`, pure, one rule for customer and reception): an amount is valid if it is a preset, or if a custom amount is allowed and it lies within `[min, max]`. It must be a whole unit of the currency (`% 100 === 0`), which also means **a cash top-up never rounds**. Otherwise 400 `CREDIT_TOP_UP_AMOUNT_INVALID`. No presets and no custom amount means top-ups are off (409 `CREDIT_TOP_UP_OFF`), and the screens offer none. The settings default to exactly that, so a new centre promises nothing until its admin decides.

**The order:** one `OrderLine` (`kind: credit_top_up`, `bookingId: null`, `quantity: 1`, `vatRateBp: 0`, Q1), one `OrderDuePart` (`charge`, `dueAt: now`), one `Payment` with one `PaymentPart` (`bookingId: null`). `TOTAL_LINE_KINDS` does not contain the kind, so no booking total or price reader ever sees it.

**Charge first, then settle, in one transaction, only when the money is there:**
- **Desk** (`POST /reception/customers/:customerId/credit/top-ups`, request transaction): `LIVE_PROFILE` applies, because this is a write about a person. The company gate applies, because a receipt follows. `clientRequestId` replays. Cash or terminal, one tender (drawn as single select).
- **Online** (`POST /me/wallet/top-ups`, manual transaction): `onlineBlocked` refuses (open question "Online sale paths"). A debt does not refuse in the API: paying a debt from new credit is a legitimate way out, though the wallet draws the debt first. At most one live payment per profile, shared with payments §2.12 (409 `PAYMENT_IN_PROGRESS`). The order and the `created` payment are written, then `startForOrder` runs. `label` is `Kredit <first 8 of id>`, 15 characters. Nothing is posted until `PAID`.

On `PAID`, `PaymentConfirmer.applyState` calls `CreditTopUps.charge(tx, payment)` **after the guarded status update and before allocation**: `credit_top_up` (Dr order, Cr `customer_credit`), then the normal `payment` posting (Dr `gateway_clearing`, Cr order). In that order the allocation finds something outstanding. In the other order the general rule of payments §2.5 would send the money back as surplus (Review Focus 2).

**A top-up has no late money.** Gateway `PAID` after a local `cancelled` (payments §5.3: the API wins) simply credits the customer: nothing was held and nothing can be missed. An abandoned attempt leaves an order with no account and no entries, which reads owed 0 (payments §2.2). It is left in place: harmless, and it is the record of the attempt.

**On a merged profile:** the posting resolves the survivor (`merged_into_id`), so money paid just as a merge runs lands on credit somebody can use (Review Focus 6).

### 2.4 Spending, and the reservation (CRD-2)

**Who draws what.**

| Path | Draw | Why |
|---|---|---|
| Online checkout, credit tile on | `min(spendableOnline, remainder after cards)`. The customer does not type an amount | One decision, one tap. "Partly" means credit pays part of the booking, as in the card's 300 + 100 |
| Online, an unpaid booking or a debt | `min(available, outstanding)`. The deposit does not protect it | Settling a fee is what a deposit is for (§2.5) |
| Desk | Any amount up to `min(available, Σ items)`, per tender as cash and terminal are | Reception may split as the customer asks. No online rule applies (ADR-0064) |

**A stale draw is refused, not adjusted.** Online bodies carry `expectedMinor`, the figure the customer saw. A different result is 409 `CREDIT_CHANGED [drawMinor]`, as `BENEFIT_COVERAGE_CHANGED` works.

**Full credit:** `POST /bookings/orders/:id/confirm` with `remainder: 'credit'` and `credit: { expectedMinor }`. `RemainderMethodEnum.CREDIT` joins `remainderMethods` only when the draw covers the whole remainder.

**Credit plus desk:** `confirm` with `remainder: 'pay_later'` and `credit`. The rest stays a charge, and only where pay later is allowed.

**Credit plus gateway:** `POST /bookings/orders/:orderId/pay` with `credit`. This is the case with a gap in it: the customer sits on Comgate's page for up to half an hour and the credit must still be there on return.

| Option | Verdict |
|---|---|
| Post `credit_spend` at prepare, reverse it on every exit | Every exit is a money path: cancel, failure, late money, reconcile giving up, another customer's `expireStale`. One forgotten exit loses a customer's money. And a held order would read as settled |
| Post at `PAID` with no reservation, and handle a shortfall | The customer spends elsewhere meanwhile, then pays for a booking that cannot confirm. Refusing it after the money moved is the worst moment to refuse |
| **`Payment.creditReservedMinor` on the live gateway payment** | Chosen. `available` subtracts it. Posting happens at `PAID`. **A reservation has no release path because it needs none:** when the payment stops being live it stops counting |

"Live" is `created` or `pending` with `createdAt` within reconcile's 8 days, the same window as P5, so a stuck payment cannot pin credit forever.

**At `PAID`** (`BookingPaymentService.confirmPaid`, in `applyPaid`, after the order lock): lock the credit account; if `balance ≥ creditReservedMinor`, create a `Payment` (`tender: credit`, `paid`), allocate it, post `credit_spend`; then the gateway payment posts as ever. Credit first, so it takes the courts in display order and the gateway the rest. T5a's prepare writes the gateway's parts from the same walk over the outstanding less the draw, so both agree. If the balance has somehow fallen short (a restore, a mistaken direct write), `confirmPaid` answers `too_late` and the whole gateway amount goes back under the existing rule. Nothing is half-confirmed.

**Late money:** no credit is drawn at all, since the draw happens only on confirmation. The reservation lapses with the status change.

**The gateway minimum:** `gateway` stays in `remainderMethods` only while `remainder − draw` is at least the currency's minimum (1 CZK, 0.10 EUR; `Payment.amountMinor > 0` is a CHECK). Below it the customer sees a remainder they can settle at the desk, or tops up by the difference.

**Documents and mail.** A credit `Payment` gets a receipt like any other (number from the series, VAT per the lines, "Uhrazeno kreditem"), so a 300 + 100 booking has two receipts, as a cash and terminal split does. **It sends no mail:** the booking's own confirmation already goes out, a second "Platbu jsme přijali" would claim money arrived, and the document is in "Moje platby". T7's rule for `payment_too_late` gains this case.

**`BookingSettlementService.syncPaid`** runs after every spend, so status follows the money.

### 2.5 The deposit (BKG-7)

`eligibility.service.ts` and `limitApplies` already read `creditBalance`. Three things change:
1. **They read `creditAvailable`.** Otherwise one sum could count as both a deposit and a reserved payment.
2. **The deposit is held at checkout.** "Can only book while holding a deposit" is hollow if the first booking may spend it. While the strikes reach the count, `spendableOnline = max(0, available − deposit)`. The check runs in the lock, so two parallel checkouts cannot both pass.
3. **Copy becomes true.** The limit notice gains "Dobít kredit", and the wallet shows the required figure. `depositCaption` ("Dokud nejde dobít kredit…") is deleted, and `LimitCard`'s comment and its test change with it.

**Not protected:** paying a debt, staff at the desk, a payout, an expiry. Each can take the balance below the deposit, and the customer is then limited again, which is correct.

**Staff can still lift the limit** (existing).

### 2.6 Debts (BKG-13)

`POST /me/debts/credit-spend` draws `min(available, Σ past-due)` over the same rows as `outstandingPastDue`, oldest due first. The card's case: 100 credit against a 400 fee draws 100, and 300 stays a receivable. Credit never goes negative, and the block stays until the rest is paid.

**A fee is not drawn automatically.** The spec says fees nobody prepaid become a debt and the customer "cannot book online until they pay it, online or at the desk". Taking money from a balance without an act by the customer is a contract question (Q5), so the safe default is an explicit tap: the debt notice offers "Zaplatit z kreditu" with the figure.

### 2.7 Getting money out (CRD-5)

Two routes, for two different needs:

| | Refund of a top-up payment | Payout of the balance |
|---|---|---|
| **Purpose** | Undo one top-up: a mistyped cash amount, a mistaken online top-up | Hand back what remains |
| **Route** | Existing `POST /payments/:paymentId/refunds` | `POST /reception/customers/:customerId/credit/payouts` |
| **Setting** | Independent of `creditPayoutAllowed`. It is the correction Payments promises for a desk mistake | Requires `creditPayoutAllowed`, else 409 `CREDIT_PAYOUT_OFF` |
| **Who** | Refund permission | Refund permission (`assertMayRefund`) |
| **Amount** | Up to `min(refundable, available)`, else 409 `CREDIT_INSUFFICIENT [availableMinor]` | The whole of `available`, with `expectedMinor`. Partial payout is left out: nobody has asked for it, and it would add a number field to a dialog that today has none |
| **Tender** | As the payment: gateway, cash, terminal. Target `credit` is 400 | Cash or terminal |

**Refund of a top-up** writes `refund` as usual, and where payments §2.7 would write the amount down against revenue it reverses the top-up instead: `credit_top_up` with opposite signs (Dr `customer_credit`, Cr order). A `failed` gateway refund (T6) must reverse **both**, or the customer has lost the credit and kept nothing (Review Focus 3).

**Payout:** a new order with one `credit_payout` line, one part, then `credit_payout` (Dr `customer_credit`, Cr order) and `refund` (Dr order, Cr `cash` or `card_terminal`, with `cash_rounding` per P13), and a `Refund`: `paymentId` null, `status: accepted`, `reason: credit_payout` (system-only code, new), `target: original_method`. `target` is not stretched by a new enum value because `RefundTarget` is also the policy's column. The `reason` is what identifies a payout. The credit note carries the one line, no VAT rows and `originalDocumentId` null. Audit `Refund.created`. Mail: the existing cash and terminal lines of `refund_issued`, which are true as written.

**The wallet states the setting truthfully:** on, "Nevyčerpaný kredit vám vyplatíme na recepci."; off, "Kredit lze použít jen na služby centra."

### 2.8 Expiry (CRD-5)

**Off by default.** `creditExpiryMonths` null: nothing expires until a centre decides, and the law on this is an open question (Q3). Allowed values 3–120 months.

**One date per customer, not per top-up.** The rule the spec names runs from the last visit, so the whole balance has one expiry date and no lots are needed. That also keeps wallet entries free of "which money expires when".

**The anchor** (`credit-anchor.ts`, static SQL, batched) is the latest of:
- a booking of the profile or a merged duplicate in `confirmed_*`, `checked_in` or `completed`, by `ends_at`, future ones included;
- a check-in of a person of the profile (imported attendance included);
- any entry on the credit account except `credit_expiry` itself, by `occurredAt`.

**The third line goes beyond the spec's "last visit", deliberately:** without it someone who tops up today, having last visited 13 months ago, would lose the money tomorrow. And a future booking keeps credit alive up to the day of play. So the drawn caption gains words (D-K4).

**`expiresOn`** = the anchor's centre-local date + N months, through `local-time.ts`. The credit lapses at the end of that local day.

**`CreditExpiryTask`**, daily (ADR-0057's three parts: `src/sales/credit/cron/credit-expiry.task.ts`, `src/cron/credit-expiry.ts`, a deployment entry). Active centres with a rule only; `prelive` writes nothing (migration: "nobody gets an e-mail because of the move") and suspended waits. Each centre in `TenantDb.run` steps, walking accounts with a positive balance by id, at most 500 per run. A failing centre is logged by id and skipped, with a non-zero exit at the end. Profiles that are anonymised or merged away are skipped.

| Situation today | Action |
|---|---|
| `today ≥ expiresOn − 30 days`, no warning yet for this `expiresOn` | Outbox row `credit_expiry_warning`, dedupe `credit_expiry_warning:{profileId}:{expiresOn}`, payload `{ expiresOn, balanceMinor }` |
| `today > expiresOn`, and a warning for this `expiresOn` was **sent** at least 30 days ago | In one transaction: lock, re-read anchor and balance, post `credit_expiry` for `available` (Dr `customer_credit`, Cr `credit_breakage`) |
| `today > expiresOn`, no such warning | Nothing yet, but a warning is written if none exists, so its 30 days now run |

**Never expired without a sent warning.** That is the promise on the wallet, and "sent" means `NotificationOutbox.status = sent` with `sentAt`, read at the moment of expiry. Four cases follow from it, all safe for the customer:
- A rule newly switched on, or shortened, cannot take money sooner than 30 days after the mail.
- Importing a balance whose anchor is long past (migration §15) gives the same 30 days, and no mail goes out until go-live.
- A new visit or top-up moves `expiresOn`, so the old warning no longer proves anything, and the source's `load` answers null (`skipped / stale`) if it has not gone yet.
- **A profile with no e-mail is never warned, so never expired.** A walk-in's balance stays until the desk sees them (Q4).

**A reserved amount is not expired:** the posting takes `available`. A payment in flight that later fails leaves a small residue that expires at the next pass.

**The mail** (`CreditMailSource`, `src/sales/credit/notifications/`, injects nothing): "Kredit {amount} u {centre} propadne {date}." and "Propadnutí posune další návštěva nebo pohyb na kreditu." One button, "Otevřít kredit". Both sentences are exactly what the system does.

**No mail on the expiry itself.** The spec asks only for the warning; the entry is in the wallet.

**Restore** (`POST /customers/:customerId/credit/restore-expired`, centre admin, audited): reverses the net of `credit_expiry` on the account, whole, by the same kind with opposite signs. A customer who complains the week after has no other way back, and refusing them would make staff reach for a fake top-up. It is not free credit: it only ever puts back what the expiry took, and the net is 0 afterwards, so a second call answers 409 `CREDIT_NOTHING_EXPIRED`. The new entry moves the anchor, so it cannot lapse again the next night.

### 2.9 Test money

**A test-mode top-up posts real `customer_credit`**, because that is how a centre and QE exercise the flow, and jih's seeded account is in test mode. Left alone, it breaks payments' rule that "a test payment must never confirm a live booking": once the centre goes live, test credit could pay for a real court or be paid out in real cash.

**At `PATCH /payment-gateway/mode` to live, in the same transaction**, `CreditTopUps.voidTestMoney(tx)` walks paid top-up payments with `testMode: true` and `testCreditVoidedAt` null, newest first. For each it takes the credit lock and reverses `min(available, amount)`: `credit_top_up` and `payment`, opposite signs. Test credit already spent went on test bookings, so it stays spent. It stamps `testCreditVoidedAt`. The audit value of `PaymentGatewayAccount.changed` gains `testCreditVoidedMinor` and a count. Test documents stay as they are: they already carry the watermark and no series number (P9). `PAYMENTS_LIVE_ALLOWED` is still the gate before any of this.

**A credit `Payment` drawn online pins `testMode` from the centre's active gateway account**, as a gateway payment does. So while a centre is on test, its online credit receipts are `TEST-…`, take no series number and stay out of the daily sums, and the same request cannot burn a live number. At the desk nothing is test mode (P9).

### 2.10 Reads for the customer (CRD-6)

**Entries are read, never stored as labels.** A wallet row is one transaction on the account. Its label comes from what else that transaction touched, in a fixed number of batched reads:

| Transaction | Row (cs) | Sign |
|---|---|---|
| `credit_top_up`, its payment by tender and channel | "Dobití · Google Pay", "Dobití · Apple Pay", "Dobití · online", "Dobití · hotově", "Dobití · terminál" | + |
| `credit_top_up` reversal | "Oprava dobití" | − |
| `credit_spend`, booking in the order entries | "Squash · Kurt 2" | − |
| `credit_spend`, fee part | "Storno poplatek · Squash" | − |
| `refund` to credit | "Vrácení · Squash · Kurt 2" (the drawing's "Vrácení storna" where the reason is `customer_cancelled`) | + |
| `credit_expiry`, its reversal | "Propadlý kredit", "Obnovení propadlého kreditu" | −, + |
| `credit_payout` | "Výplata kreditu · hotově" with a link to the document, since it has no other home | − |
| `profile_merge` | "Převod ze sloučeného účtu" | + |
| `opening_balance` | "Zůstatek z předchozího systému" | + |

Names read from `OrderLine` labels and the booking's resource, never from an append-only row, and never a staff name.

**Merged profiles:** the survivor's own account. A duplicate's money arrived through the `profile_merge` entry.

## 3. Schema delta and ERD delta

### 3.1 Prisma (`api/prisma/schema.prisma`)

```prisma
// CentreSettings (the two pending fields land, four are new)
creditTopUpPresetsMinor   Int[]    @default([]) @map("credit_top_up_presets_minor")
creditCustomAmountAllowed Boolean  @default(false) @map("credit_custom_amount_allowed")
creditCustomMinMinor      Int?     @map("credit_custom_min_minor")
creditCustomMaxMinor      Int?     @map("credit_custom_max_minor")
creditExpiryMonths        Int?     @map("credit_expiry_months")
creditPayoutAllowed       Boolean  @default(false) @map("credit_payout_allowed")

// Payment
creditReservedMinor Int       @default(0) @map("credit_reserved_minor")  // What this live gateway payment draws from credit when paid
testCreditVoidedAt  DateTime? @map("test_credit_voided_at") @db.Timestamptz(3)

enum Tender        { gateway cash card_terminal credit }   // + credit
enum OrderLineKind { … credit_top_up … credit_payout }     // + credit_payout
enum RefundReason  { … credit_payout }                     // + credit_payout, system-only
// Activity: paymentMethods @default([gateway, credit])
```

No new table. `LedgerAccountKind`, `LedgerTransactionKind` and `NotificationKind` already hold every value needed.

### 3.2 Migration (`*_credit`, generated; hand-SQL per ADR-0010)
- **CHECKs:** `centre_settings_credit_custom` (`NOT allowed OR (min IS NOT NULL AND max IS NOT NULL AND 0 < min AND min <= max)`); `centre_settings_credit_expiry` (null or 3–120); `centre_settings_credit_presets` (at most 6, each above 0); `payment_credit_reserved` (`credit_reserved_minor >= 0 AND (credit_reserved_minor = 0 OR tender = 'gateway')`).
- **Index:** partial on `payment (centre_id, customer_profile_id) WHERE credit_reserved_minor > 0 AND status IN ('created', 'pending')`, which `creditAvailable` reads on every checkout.
- **Backfill:** `catalogue_activity.payment_methods` gains `credit` on every row. It offers nothing to someone with no balance.
- **`sales_order_line_amounts`:** `credit_payout` falls in its `ELSE` branch (amount ≥ 0), unchanged. So does `credit_top_up`.
- **`bts_app` grants:** `payment` UPDATE is already whole-row; nothing changes. The not-below-zero trigger is unchanged.
- **Risk:** additive only. Adding enum values takes a brief lock and is roll-forward. No live centre.

### 3.3 ERD delta (`api-dev` lands it with the schema, C0; line 3 is never touched)

Diagram: `CentreSettings` loses "pending: credit" on both fields and gains the four; `Payment` gains the two columns. No new relation.

```mermaid
erDiagram
  CentreSettings {
    uuid id PK
    uuid centreId FK, UK
    intArray creditTopUpPresetsMinor "at most 6; empty = no presets"
    bool creditCustomAmountAllowed
    int creditCustomMinMinor "nullable"
    int creditCustomMaxMinor "nullable"
    int creditExpiryMonths "nullable = never; 3-120"
    bool creditPayoutAllowed
  }
  Payment {
    uuid id PK
    Tender tender "credit = drawn from customer_credit"
    int creditReservedMinor "gateway only; counted while the payment is live"
    timestamptz testCreditVoidedAt "nullable"
  }
```

**`Entities` rows (replace):**
- `Payment`: "One sum by one tender: gateway, cash, terminal, or credit drawn. Goes to due parts through `PaymentPart`. Unique per (centre, provider, transaction). A live gateway payment reserves credit by a column, drawn only when it is paid. Pinned to its gateway account and test mode. The daily summary is a query over it." | PAY-1, PAY-2, PAY-5, PAY-6, XC-13, CRD-2
- `Order`: add "A credit top-up or payout is an order with no booking."
- `LedgerAccount`: unchanged; it already states the balance is never negative.

**`Enums`:** `Tender` + `credit`; `OrderLineKind` + `credit_payout`; `RefundReason` + `credit_payout`.

**Choices (renumber at landing; ERD last is 97):**
98. **Spending credit is a `Payment` with `Tender.credit`.** Alternative: a bare `credit_spend` transaction. Why: parts, allocation, replay, receipt, refund walk and daily line already exist per `Payment`.
99. **A top-up and a payout are orders with no booking.** Alternative: direct ledger postings. Why: Choice 4; the document, the refund and the daily line follow without a second path.
100. **A live gateway payment reserves credit by a column.** Alternative: post at prepare and reverse on every exit. Why: a reservation that lapses by itself has no exit to forget.
101. **One expiry date per customer, from a composite anchor, only after a sent warning.** Alternative: lots per top-up. Why: the spec's rule runs from the last visit; lots would add allocation and nothing a customer asked for.
102. **`Refund` carries a payout as `reason: credit_payout`, `paymentId` null.** Alternative: a new table. Why: the credit note, the drawer and the audit already read `Refund`.

## 4. API contract

**Access:** explicit on every route; `Cache-Control: no-store`; no `{ support: true }` (support sees no money routes in v1). Suspended centre → 503, per the existing rule. Tag `CREDIT_TAG`.

| Verb + route | Access | Body / query | Response |
|---|---|---|---|
| `GET /me/wallet` | signedIn | — | 200 `WalletDto` |
| `GET /me/wallet/entries` | signedIn | `PaginatedQuery` | 200 `Paginator<CreditEntryDto>` |
| `POST /me/wallet/top-ups` | signedIn, manual tx | `{ amountMinor, channel }` | 201 `PaymentStartDto` |
| `POST /me/orders/:orderId/credit-spend` | signedIn | `{ expectedMinor }` | 201 `MyPaymentDto` |
| `POST /me/debts/credit-spend` | signedIn | `{ expectedMinor }` | 201 `MyPaymentDto[]` |
| `GET /customers/:customerId/credit` | reception | — | 200 `CustomerCreditDto` |
| `GET /customers/:customerId/credit/entries` | reception | `PaginatedQuery` | 200 `Paginator<CreditEntryDto>` |
| `POST /reception/customers/:customerId/credit/top-ups` | reception | `{ clientRequestId, amountMinor, tender: cash \| card_terminal }` | 201 `DeskTopUpDto` |
| `POST /reception/customers/:customerId/credit/payouts` | reception + `assertMayRefund` | `{ clientRequestId, expectedMinor, tender: cash \| card_terminal }` | 201 `RefundDto` |
| `POST /customers/:customerId/credit/restore-expired` | centre_admin | `{ expectedMinor }` | 200 `CustomerCreditDto` |
| `GET`, `PATCH /credit-settings` | centre_admin | autosave one field | 200 `CreditSettingsDto` |

**Changed routes:**
- `POST /booking/price`, `HeldOrderDto`: `checkout.credit: { balanceMinor, spendableMinor, drawMinor } | null`, for the cards in the request. null when the activity's `paymentMethods` lacks `credit`, the company gate fails, or `balanceMinor` is 0. **The client shows `drawMinor` and never computes a `min`.**
- `RemainderMethodEnum` gains `CREDIT`, per §2.4. `checkout.remainderMethods` includes it, and drops `GATEWAY` when what remains is below the minimum.
- `ConfirmOrderDto`, `PayOrderDto`: `credit?: { expectedMinor: int > 0 }`.
- `RecordPaymentsDto.tenders`: `tender` gains `credit`, 1–3 tenders, `tenderedMinor` refused on it. `DeskDueDto` gains `creditAvailableMinor: number | null`, null for an anonymised person.
- `POST /payments/:paymentId/refunds`: `target: credit` on a top-up payment is 400; a credit-tender payment always returns to credit, whatever the body says. `canRefund` gains that row.
- `DailyPaymentsDto.byMethod.method` gains `credit`, a `Payment` row gains the method, and `sumMinor` of `credit` is left out of `drawer` and of "online".
- `MyPaymentDto.topUp: boolean`.
- `CustomerListRowDto.creditMinor`, the reception panel's `customer.creditMinor`: from `creditBalancesOf`.
- `ActivityDto.paymentMethods` read and written with `credit`.
- `CustomerErasurePreviewDto`, `ErasureCentreDto`: `creditMinor`, `payoutAllowed`, beside T7's blocker.
- `DayMeDto.blocked.depositMinor` is unchanged; `WalletDto.depositMinor` reads the same rule.

**DTOs** (whitelisted):
- **`WalletDto`** `{ balanceMinor, availableMinor, currency, expiresOn: LocalDate | null, expiryMonths: number | null, payoutAllowed, depositMinor: number | null, debtMinor, topUp: { presetsMinor: number[], custom: { minMinor, maxMinor } | null, online: boolean } }`. `depositMinor` is set only while the limit applies. `online` is what `gateway` needs: an active account, the company gate, an e-mail or phone.
- **`CreditEntryDto`** `{ id, at, amountMinor (positive in, negative out), kind: 'top_up' | 'top_up_corrected' | 'booking' | 'fee' | 'refund' | 'expiry' | 'expiry_restored' | 'payout' | 'merge' | 'opening', method: 'gateway' | 'apple_pay' | 'google_pay' | 'cash' | 'card_terminal' | null, booking: { activityName, resourceName, startsAt } | null, document: BillingDocumentDto | null }`. `document` only on `payout`.
- **`CustomerCreditDto`** `{ balanceMinor, availableMinor, currency, expiresOn, lastTopUp: { at, amountMinor, tender } | null, topUp (as `WalletDto`, without `online`), payoutAllowed, restorableMinor }`.
- **`DeskTopUpDto`** `{ payment: DeskPaymentDto, balanceMinor }`.
- **`CreditSettingsDto`** `{ presetsMinor, customAllowed, customMinMinor, customMaxMinor, expiryMonths, payoutAllowed, currency }`. `PATCH` takes any one of them. Switching `customAllowed` on with no range fills a per-currency default (`creditDefaults`: CZK 100–20 000, EUR 5–1 000), the drawing's figures.

**New `ErrorCode` values:** `CREDIT_TOP_UP_AMOUNT_INVALID`, `CREDIT_TOP_UP_OFF`, `CREDIT_INSUFFICIENT [availableMinor]`, `CREDIT_CHANGED [drawMinor]`, `CREDIT_PAYOUT_OFF`, `CREDIT_UNAVAILABLE` (an anonymised person at the desk), `CREDIT_NOTHING_EXPIRED`. Reused: `BOOKING_BLOCKED`, `PAYMENT_IN_PROGRESS`, `PAYMENT_METHOD_UNAVAILABLE`, `COMPANY_INCOMPLETE`, `NOTHING_DUE`, `CUSTOMER_ANONYMISED`, `CUSTOMER_MERGED`, `CONFLICT`, `GATEWAY_UNAVAILABLE`.

**Client impact:** web `npm run generate-api`; mobile regenerates in `verify`; `api/openapi.json` re-dumped.

## 5. Ledger postings

Notation is payments §2.3: debit positive. All amounts in haléře. A row on an order carries its part, and for a court its booking.

| Cause | Kind | Dr | Cr |
|---|---|---|---|
| Top-up, money arrived | `credit_top_up` | order | `customer_credit` |
| … the money | `payment` | `gateway_clearing` / `cash` / `card_terminal` | order |
| Credit spent | `credit_spend` | `customer_credit` | order, per part and booking |
| Refund to credit | `refund` | order | `customer_credit` |
| Top-up refunded | `refund` + `credit_top_up` opposite | order; `customer_credit` | tender account; order |
| Expiry | `credit_expiry` | `customer_credit` | `credit_breakage` |
| Expiry restored | `credit_expiry` opposite | `credit_breakage` | `customer_credit` |
| Payout | `credit_payout` + `refund` | `customer_credit`; order, `cash_rounding` if rounded up | order; `cash` / `card_terminal` |
| Merge | `profile_merge` (T2) | duplicate's `customer_credit` | survivor's `customer_credit` |
| Import | `opening_balance` (migration §7.2) | `migration_equity` | `customer_credit` |

**Builders** in `posting.ts`, each pure and returning `EntryDraft[]`: `creditTopUpEntries`, `creditSpendEntries`, `creditExpiryEntries`, `creditPayoutEntries`.

**Actor:** `customer` with no id; a staff member by staff id; `system` for expiry; `import` for opening balances.

### Worked examples

**A. Eva tops up 1 000 Kč online (the card).**

| Tx | Account | Amount |
|---|---|---|
| `credit_top_up` | order T | +100000 |
| | `customer_credit` | −100000 |
| `payment` | `gateway_clearing` | +100000 |
| | order T | −100000 |

Order T: 0. Balance: 1 000 Kč. Then −250 and −120 by two `credit_spend` transactions: **630 Kč**.

**B. A 400 Kč booking, 300 from credit, 100 by card (the card; CRD-2).** Prepare: gateway `Payment` 10000, `creditReservedMinor` 30000. `available` drops by 300 at once and `balance` does not. On `PAID`:

| Tx | Account | Amount |
|---|---|---|
| `order_charge` | order | +40000 |
| | `revenue` | −40000 |
| `credit_spend` (`Payment` tender credit, 30000) | `customer_credit` | +30000 |
| | order | −30000 |
| `payment` (`Payment` gateway, 10000) | `gateway_clearing` | +10000 |
| | order | −10000 |

Order 0, `settledByBooking` 40000, `confirmed_paid`, two receipts.

**C. The same booking cancelled with a 100 Kč fee, policy "to credit" (BKG-6).** `S` 40000, `F` 10000, `R` 30000, `W = T − (S − R)` 30000.

| Tx | Account | Amount |
|---|---|---|
| `refund` | order | +30000 |
| | `customer_credit` | −30000 |
| `order_adjustment` | `revenue` | +30000 |
| | order | −30000 |

Order 0, revenue keeps 10000, balance up by 300 Kč.

With the policy "to the original method" (the walk is newest first, and credit posted first, so it is older): 100 Kč goes to the card (`Refund` gateway, `pending`), 200 Kč goes back to credit (`Refund` on the credit `Payment`, `accepted`). Credit spent never leaves as cash.

**D. 100 Kč of credit against a 400 Kč fee (the card; BKG-13).**

| Tx | Account | Amount |
|---|---|---|
| `credit_spend` | `customer_credit` | +10000 |
| | order (fee part) | −10000 |

Balance 0. Order +30000: a debt of 300 Kč, and online booking stays blocked. The guard is never tested: the draw was capped.

**E. Expiry and restore (the card).** Balance 500 Kč, warning sent 31 days ago, `expiresOn` yesterday: `credit_expiry` `customer_credit` +50000, `credit_breakage` −50000. Restored: the same with opposite signs.

**F. Payout of 630,50 Kč in cash.**

| Tx | Account | Amount |
|---|---|---|
| `credit_payout` | `customer_credit` | +63050 |
| | order P | −63050 |
| `refund` | order P | +63050 |
| | `cash_rounding` | +50 |
| | `cash` | −63100 |

Balance 0, order P 0, the drawer gives 631 Kč, `Refund.amountMinor` 63050 in order money, `roundingMinor` the 50 between them (P13; the sign follows T2's cash refund).

**G. A mistaken online top-up of 2 000 Kč, refunded, then the gateway refuses.**

| Step | Tx | Account | Amount |
|---|---|---|---|
| Refund requested | `refund` | order T | +200000 |
| | | `gateway_clearing` | −200000 |
| | `credit_top_up` opposite | `customer_credit` | +200000 |
| | | order T | −200000 |
| `failed` (T6) | `refund` opposite | `gateway_clearing` | +200000 |
| | | order T | −200000 |
| | `credit_top_up` | order T | +200000 |
| | | `customer_credit` | −200000 |

Back where it started: order T 0, balance 2 000 Kč. Without the last pair the customer would have no credit and no refund.

**H. Going live with 500 Kč of test credit, 200 Kč of it already spent on a test booking.** Available 300 Kč, top-up 500 Kč: reverse 300 by `credit_top_up` and `payment`, opposite signs. Balance 0, `testCreditVoidedAt` set.

## 6. Business rules per service

**`src/sales/credit/`** (domain; `sales-public-surface` admits `credit/credit.service`, `credit/credit-spend.service`, `credit/credit-top-ups.service`, `credit/credit-rules`):
- `credit-rules.ts`, pure: `validTopUpAmount(settings, amountMinor, currency)`, `creditDefaults(currency)`, `expiresOn(anchorDate, months)`, `expiryAction(input): 'none' | 'warn' | 'expire'`.
- `credit.service.ts`: `lock`, `balance`, `available`, `entries` (read and label batch), `restoreExpired`.
- `credit-spend.service.ts`: `spend(tx, { profileId, parts, amountMinor, actor })` creates the credit `Payment`, posts through T3's `settle`, issues the receipt. `spendable` is decided by its caller.
- `credit-top-ups.service.ts`: `create` (order, line, part), `charge`, `reverse`, `restoreAfterFailedRefund`, `voidTestMoney`, `payout`.
- `credit-anchor.ts`: the batched anchor SQL.

**`src/payments/credit/`** (routes; payments may call domain, never the reverse): `wallet.controller.ts`, `me-credit-spend.controller.ts`, `desk-credit.controller.ts`, `wallet.service.ts`, `credit.mapper.ts`, `credit.dto.ts`. Online top-ups call T5c's `PaymentsService.startForOrder`.

**`src/centre/credit-settings/`:** controller, service, DTO, mapper, `config.ts`. It writes `CentreSettings` under the configuration lock, like P2-T1's company route.

**Lock order:** orders by id (`lockOrder`), then the credit account, then bookings by version, then `NumberSeries` last (payments §6). Top-up, payout and expiry take no order lock first because their order is new or absent.

**No external call in a transaction.** `POST /me/wallet/top-ups` is a manual-transaction route: prepare, gateway, record.

**Mapper:** `CreditMapper.toEntry(row, extra: { bookings, payments, documents })`, no database.

## 7. Concurrency, tenancy and audit

- **Spending and spending:** the credit lock serialises. Two tabs paying from one balance: the second gets `CREDIT_CHANGED` or `CREDIT_INSUFFICIENT`, never a refused COMMIT. Proved on the pg suite: PGlite swallows a failed COMMIT.
- **Refund meets spend:** T2's refund to credit takes no credit lock, and only adds. A concurrent `version` loss answers 409 `CONFLICT`, as every owner-account posting does, and the customer retries.
- **Expiry meets spend:** expiry takes the lock and re-reads. A top-up in the same moment moves the anchor, and the re-read sees it.
- **Tenancy:** an account hangs on a profile and a profile on a centre; RLS forces the rest. **CRD-3 is a test, not a feature:** the same person at jih and sever reads two balances, and no route takes a centre id.
- **"Is this mine?" (XC-3):** `/me/*` by the caller's profile and merged ids; another customer's order 404. Foreign staff ids 404.
- **Audit:** `AuditedEntity` gains `CreditSettings` (category `settings`) and `CreditExpiryRestore` (`money`: amount only). Desk top-ups write `Payment.created`, payouts `Refund.created`, both existing (`money`). A desk credit spend is `Payment.created` through the existing route. `PaymentGatewayAccount.changed` gains `testCreditVoidedMinor`. Expiry and voiding have no person behind them, so expiry is not an audit entry: ADM-5 is staff actions, and the ledger holds `actorKind: system`. **Every new `auditLog.action.*` key in cs and en**, or `AuditLogView.test.tsx` fails.
- **`AUDITED_WRITES`:** the plan's table.
- **No personal data in logs (NFR-11):** ids and amounts only. Outbox payload `{ expiresOn, balanceMinor }`.
- **XC-13:** nothing here touches a card.

## 8. Seams and changes to existing code

### 8.1 What each Payments task must leave open

**"Ask now"** means the task is not closed, and telling its agent costs one line and saves a later edit. **"Credit adds"** means nothing is asked of that task: the credit task edits its file afterwards.

| Task | Seam | When |
|---|---|---|
| **T3** | `PaymentPostingService.settle` keeps "tender → debit account and ledger kind" in **one function** (`tenderPosting(tender, profileId)`), so `credit` is one new case | Ask now |
| **T3** | `allocation.ts` and `settle` accept a part with `bookingId: null` and an order with no booking | Ask now |
| **T3** | `documentLines`: a line with `vatRateBp: 0` gives no VAT row even for a VAT payer, and a `credit_top_up` line is a valid source | Ask now |
| **T3** | `issueCreditNote` works with `paymentId` null and `bookingId` null (lines from the order), `originalDocumentId` null | Ask now |
| **T3** | `RecordPaymentsDto` tender validation and "`Σ items = Σ tenders`": `credit` | Credit adds (C3) |
| **T2** | `refund-split` is written as an **exhaustive switch over `Tender`**, so `credit` fails to compile until handled. Row: target credit, `accepted`, staff and customer, posting Dr order / Cr `customer_credit`, `paymentId` set | Ask now; the row itself: credit adds (C4) |
| **T2** | The manual route's write-down of an ended order is **one function** (`writeDownForRefund(tx, order, amount)`), so a top-up order branches to reversing `credit_top_up` | Ask now |
| **T2** | `canRefund` for a customer: "any of it paid at the desk" looks at `cash` and `card_terminal` by name, not "not gateway" | Ask now |
| **T2** | `LedgerProfileMerge` as planned. A refund to credit resolves the survivor (their Review Focus 5) | Already planned |
| **T5a** | `prepare` computes the amount and the parts in one function taking a `creditDrawMinor` argument, 0 for now | Ask now |
| **T5a** | `confirmPaid`: a named point **after** `order_charge` and **before** the gateway's posting | Ask now |
| **T5a** | `applyState`, for a payment with no `heldOrderId`: a named point **after** the guarded update and **before** allocation (top-up `charge`) | Ask now |
| **T5a** | `PayOrderDto`, `options`, `remainderMethods` with `credit` | Credit adds (C5) |
| **T5c** | `startForOrder(tx, { orderId, parts, amountMinor, label, channel })` takes the `label` from its caller and does not assume a booking; "one live payment per profile" lives in one check | Ask now |
| **T6** | `failed` and `accepted → failed` call **one function** (`reverseRefund(tx, refund)`), so the top-up's second reversal is one branch | Ask now |
| **T7** | Blocker `credit` per payments §7.4, with `creditMinor` in the preview. "Skip the receipt mail" is **one predicate** (`receiptMailWanted(payment)`), already needed for `payment_too_late` | Ask now; credit tender and `payoutAllowed`: credit adds (C7) |
| **T8** | `byMethod`'s method is a function of the payment; an order with no booking gives a label from its line; a refund with `tender` null counts in no method and not in the drawer | Ask now; `credit`: credit adds (C7) |
| **T9** | `clearSeededLedger` removes whole transactions, with their payments, refunds and documents, including on orders with no booking | Ask now |
| **W1** | `PaymentReturnView` branches on what was paid, not only "booking or debt" | Credit adds (CW1) |
| **W2** | `TakePaymentDialog` builds its tiles and amount fields from a list of tenders | Ask now |
| **P2-T2** | Landed. `setMode`'s transaction calls `voidTestMoney` when going live | Credit adds (C7) |
| **P2-T3** | Moves `AutosaveCell` to `components/form/` | CW4 waits, or imports from wherever it then is |

### 8.2 Order and deposit copy in existing screens
- `web/src/features/booking-rules`: `depositCaption` deleted; "Záloha = nejnižší zůstatek kreditu" is now true. `bookingRules.format` unchanged.
- `web/src/features/customers/card/LimitCard.tsx`: its comment and `CustomerCardView.test.tsx`'s "no deposit" assertion go; the card states the figure.
- `CheckoutCards.test.tsx`'s `/credit|online/` assertion narrows.
- `errors.BOOKING_BLOCKED_LIMIT` and the API message: "dobijte kredit nebo rezervujte na recepci", and only where top-ups are on.
- The open question "v1 copy that reads oddly" closes.

### 8.3 GDPR (§7.1 of that design, payments §7.4)

**Binding from both designs:** a positive balance blocks self-service; the admin may accept; ledger rows stay. **T7 owns the blocker.** This card adds what makes it usable, in C7:

- **Preview and copy.** `creditMinor` and `payoutAllowed` in the preview. Self-service: "Máte kredit {amount}. Nejdřív ho vyčerpejte, nebo si ho nechte vyplatit na recepci." with payout on; "Máte kredit {amount}. Nejdřív ho vyčerpejte, nebo se domluvte s recepcí." with it off. Both are true.
- **The blocker reads `balance`, not `available`.** A reservation counts as `pending_payment`, its own blocker.
- **`acceptCredit` moves no money.** GDPR §2.3.1 states "an erasure must not cancel anything or move money silently", and the debt is treated the same way: "left as an anonymous figure". So the balance stays as a figure on an anonymised profile, no `credit_expiry` is posted, and the expiry task skips it. The admin's dialog says "Zůstatek {amount} zůstane v evidenci bez jména a už ho nikdo nevyužije." It offers "Vyplatit" first when payout is on. **Q7** asks what a centre should do with such a balance; the answer lands in one place.
- **The nightly job skips a profile with a positive balance** (decision; Q7). Automatic anonymisation would silently strand someone's money with no one choosing it. `inactiveProfilesWhere` gains `AND NOT EXISTS (positive credit)`, inside the one definition, so "the number shown is the number processed" stays true. A centre that wants these gone sets an expiry rule, whose warning gives notice, or anonymises by hand. Debt stays "not a blocker", unchanged: a debt takes nothing from the person.
- **Data copy.** `PaymentsPersonalData.export` has had `credit` since T0: entries by kind and date. It gains `balanceMinor` and `expiresOn`, so the copy states what the customer has. Credit-tender payments, top-up orders and payouts come through the existing sections. No new table, so `PERSONAL_DATA_MAP` is unchanged and the size re-check of T7 holds.
- **Erasure of an order's `Refund.note`:** a payout has none.
- **Erasure figures:** unchanged, because nothing is posted. `erasure-figures` gains a case with a positive balance, equal before and after.
- **The customer list export** gains a `credit` column beside the screen's new one.

### 8.4 Merge (ADR-0060)

T2's `LedgerProfileMerge` moves a duplicate's positive credit. This card adds: `creditAvailable` subtracts reservations of the profile **and** its merged ids; the anchor reads through merged ids; a top-up charged after a merge resolves the survivor.

### 8.5 Data migration (§7.2, §7.7, §15)

- **Nothing new in the format.** `credit_balances.csv` loads through the payments' step. An import of a negative balance is already a blocker.
- **`as_of` is the seam.** The `credit_balances` step posts `opening_balance` with `occurredAt = as_of`, or `cutoverAt` when absent. The anchor reads `occurredAt`, so expiry runs from the source's date. **Named in the import task**, since that step is not built yet.
- **Imported visits count:** through `checkin_attendance` with `method: imported`.
- **`imported_settlement` refunds to credit only** (migration §7.4, T2), and now it can be spent. "A centre that wants cash back uses the payout rule": §2.7.
- **Delta on re-run** refuses an account with anything but `opening_balance`: a `credit_expiry` counts, so `prelive` writes no expiry (§2.8).
- **`IMPORT_COVERAGE`:** no new table.
- **The migration design's §7.7 line** "Credit: spending, expiry from `as_of`, the erasure blocker" is discharged by C2, C5 and C7.

### 8.6 Later cards
- **Passes:** `CreditSpendService.spend` takes parts, not bookings, so buying a pass from credit is a due part on the pass's order. "Permanentka Squash 10×" is one more entry row.
- **Bonus credit (CRD-4, P8):** a separate account or kind with its own rules. Nothing here forecloses it, and a balance read is one sum over one account today.
- **Camps (XC-25):** an instalment is a due part; credit settles it like any other.

## 9. Dependency-cruiser rules (`api/.dependency-cruiser.cjs`)

| Rule | From | To (forbidden) | Task |
|---|---|---|---|
| `sales-public-surface` (changed) | as is | adds `credit/credit.service`, `credit/credit-spend.service`, `credit/credit-top-ups.service`, `credit/credit-rules`, `credit/cron/credit-cron.module`, `credit/cron/credit-expiry.task`, `credit/notifications/credit-mail.source` to the reachable files | C1, C2 |
| `credit-rules-pure` (new) | `^src/sales/credit/credit-rules\.ts$` | `^(generated\|src/prisma\|node_modules/@nestjs\|node_modules/@prisma)` | C1 |
| `credit-mail-source-binding` (new) | `^src/(?!sales/credit/\|notifications/cron/notifications-cron\.module\.ts$)` | `^src/sales/credit/notifications/` | C2 |

`sales-not-to-booking` is unchanged: the anchor reads booking tables through Prisma. `payments-not-from-domain` is unchanged: `src/payments/credit/` calls sales, never the reverse. On the web: `features/wallet`, `features/credit-settings` are features; `components/credit/TopUpFields.tsx` is shared by the wallet and the desk dialog, so `features-not-to-each-other` holds.

## 10. Seed (`api/prisma/seed/credit.seed.ts`; C8, after Payments T9)

Idempotent, through the same posting builders. The money is real: `Payment`, parts, documents.

- **jih settings:** presets 500 / 1 000 / 2 000 / 5 000 Kč, custom allowed 100–20 000 Kč, expiry 12 months, payout off.
- **sever settings:** presets only (custom off), EUR, no gateway, so desk top-ups only.
- **Eva Svobodová at jih** (card): +1 000 online, −250 a booking, −120 add-ons and booking part = **630 Kč**, shown on her customer card.
- **`test-customer`** (needs a login for the wallet): 1 240 Kč at jih, with the drawing's rows: Dobití, Vrácení storna, a booking; **0 at sever**, which is the CRD-3 evidence (M3). Kept free of debt (T1's decision).
- **A 400 Kč booking paid 300 from credit + 100 by card**, `test-customer`, future, two receipts.
- **A desk top-up** of 1 000 Kč cash by `test-reception`, on Filip Novotný, today, so it reads in "Platby dne". T9's "3 cash 1 200" figures gain it, and T9's accept line is updated in the same commit.
- **Expiry, three new desk profiles with an e-mail** (`people.ids.ts`): 500 Kč, last visit 11 months ago (a warning due at the next run); 500 Kč, last visit 13 months ago, `credit_expiry` posted (card), balance 0, restorable; 300 Kč, last visit 13 months ago, warning `sent` 31 days ago (expires at the next run). Plus one with no e-mail, 200 Kč, last visit 14 months ago, which never expires.
- **BKG-13:** `test-customer-debt` gets 100 Kč, below their seeded fee, so "Zaplatit z kreditu" draws 100 and the debt stays. A desk profile carries the card's exact figures, 100 Kč against a 400 Kč fee.
- **BKG-7:** `test-customer-limited` keeps 0, so the limit notice shows; the deposit figure is the seeded rule's.
- **Test money:** jih's account is in test mode, so a real online top-up in QE is test money; the seed plants none.
- **`.example.env`, `test/config/.env.test`:** nothing new. `docs/testing-guide.md` gains its section.

## 11. Web (strict)

**Routes:** `WALLET_ROUTE` `/credit`; `ADMIN_CREDIT_ROUTE` `/admin/products/credit`. **Tab bar:** "Kredit" returns between "Moje" and "Profil" with `#i-wallet`, as drawn everywhere (D-K6). "Moje platby" stays a row in Profil (owner).

**`screen-account-wallet`** → `features/wallet/WalletView.tsx`:
- **Balance:** "Zůstatek ve Sportcentru Jih", `t-fig`, with number glide. Plain, not on a card (D-K1).
- **Debt first.** With `debtMinor > 0` the alert and "Zaplatit {debt}" per the second frame, plus, when `availableMinor > 0`, "Zaplatit z kreditu {draw}" as the one filled button and the online button secondary. No "Dobít" block in this state, as drawn.
- **"Dobít":** chips from `topUp.presetsMinor` (a short fixed set, so chips), "Jiná částka" per `numberInput.ts` (`whole`, unit `Kč` inside, `numberInputMode`, paste guard), hidden when `custom` is null, with "Od {min} do {max}". No block at all when top-ups are off. `topUp.online` false: "Dobít kredit můžete na recepci." and no dock.
- **Dock:** the amount, "nový zůstatek {sum}" (display only, the response is what counts), the button. "Dobít přes Google Pay" or "Apple Pay" where `utils/deviceWallet.ts` says so, else "Dobít {amount}" (D-K5). Below it: "na zabezpečené stránce platební brány".
- **One caption, no card** (D-K1): the expiry sentence (§11.2) when `expiryMonths` is set, plus the payout sentence. **`depositMinor`:** "Pro rezervaci online držte na kreditu aspoň {deposit}."
- **"Pohyby":** `CreditEntryDto` rows, `amount-plus` and `amount-minus`, paged by "Načíst další". Empty: "Zatím tu nejsou žádné pohyby."
- **Not here until the passes card:** the segment control (D-K2).

**`PaymentReturnView`** (G-K2): `topUp` shows "Kredit je dobitý" with the new balance from `GET /me/wallet` and "Zpět na kredit". Waiting, cancelled, failed as G-P2, with the way back to the wallet. **Never says paid from the URL.**

**`screen-booking-checkout`** → `PaymentMethods.tsx`: the drawn "Kredit · zůstatek 1 240 Kč" tile, from `checkout.credit`. On: "Použije {draw}". When the draw covers everything, the button reads "Zaplatit kreditem {amount}". When it does not, the rest of the methods stay beneath, "Zbývá doplatit {rest}" (G-K3). `CREDIT_CHANGED`: the figure reloads and the customer confirms again. A live payment resumes as G-P1, with the credit line in it. **With the limit on:** the tile shows `spendableMinor` and "Záloha {deposit} zůstává na kreditu".

**`features/my-bookings`, debt notice:** "Zaplatit z kreditu {draw}" beside "Zaplatit online"; the booking detail reads "Zaplaceno kreditem · 370 Kč", as drawn; a mixed booking shows both lines.

**`components/payment/TakePaymentDialog.tsx`** (`screen-reception-payment`, G-K5): the third tile "Kredit" with `creditAvailableMinor` as drawn, which returns from D6. Its amount field per `numberInput.ts`, capped by the server's figure. `CREDIT_INSUFFICIENT` reloads it. Anonymised: no tile.

**`components/credit/TopUpDialog.tsx`** ("Dobít kredit", second frame): "Současný zůstatek", the shared `TopUpFields`, "Nový zůstatek", Hotově and Terminál tiles (single), "Dobít 2 000 Kč", "Zrušit" as the shared paper button. A stable `clientRequestId` per open. Saved: the receipt link when ready. Reached from the customer card's drawn action.

**`features/customers/card`:** the drawn row "Kredit · Poslední dobití 12. 10. · 1 000 Kč hotově · 1 240 Kč". The row opens a drawer on the raised surface with the entries and the two rare actions: "Vyplatit kredit" (Refund permission, setting on; `PayoutDialog`: the figure, the rounded cash sum from the server, Hotově or Terminál) and "Obnovit propadlý kredit {amount}" (centre admin, `restorableMinor > 0`, one confirmation). `screen-reception-booking-detail`'s "kredit 240 Kč" and `screen-admin-customers`' "Kredit" column appear (GDPR D5 ends).

**`screen-admin-products`, "Kredit"** → `features/credit-settings/`: nav "Produkty" leads here for now (D-K3). Two cards as drawn, each field autosaving with `FieldSaveStatus`: amounts as rows with remove and "Přidat částku" (`numberInput`, `whole`), the switch, min and max, `Platí online i na recepci.`, "Propadne po poslední návštěvě" as a months field with an off switch ("Nepropadá"), the payout switch. A lower max than min shows X with the reason. **No "Uložit pravidla kreditu"** (owner's autosave rule).

**Activity form:** "Platba kreditem" switch beside "Platba online".

**`screen-reception-daily-payments`:** the "Z kreditu · není příjem" line in "Podle způsobu platby", as drawn but as a list row, not a tile (payments D3). Rows "Dobití kreditu" and "Výplata kreditu".

**`screen-reception-refunds`:** a payout row reads "Výplata kreditu" with its document.

**`docs/testing-guide.md`:** "Kredit", "Dobití", "Platba kreditem", "Výplata a propadnutí".

### 11.1 Deviations from the mockups (each gets its line in the running notes)
- **D-K1** Balance and caption without a card. The drawn `card flat` caption and the balance tile fall under the owner's "no explainer or KPI cards"; a concept is at most one caption. G-K1 redraws them.
- **D-K2** No "Kredit | Permanentky" segment until passes land.
- **D-K3** "Produkty" holds only "Kredit", with no tab row, and autosave replaces "Uložit pravidla kreditu" (owner). Passes add the tabs.
- **D-K4** The expiry caption says "poslední návštěva nebo pohyb na kreditu", and the settings caption the same. The drawn wording would be untrue under §2.8's anchor.
- **D-K5** The dock's button names a device wallet only where one is available, and redirects (payments D1).
- **D-K6** The "Kredit" tab returns, ending the v1 note on `screen-account-profile` and D5 on `screen-admin-customers`.
- **D-K7** MultiSport stays out of the payment dialog (payments D2); the drawn tile grid becomes three.
- **D-K8** "Dobít" and the debt state are mutually exclusive, as drawn; "Zaplatit z kreditu" is new in that frame.

### 11.2 Gap drawings (`docs/html/files/mockups.html`, patched directly; strict forbids building without)
- **G-K1** Wallet: the base state; presets only (sever); no gateway; top-ups off; no entries; loading; expiry caption with payout on and off; a deposit line; debt with credit that covers it, and credit that covers part of it; desktop per the drawn split. Phone and desktop, both themes.
- **G-K2** Return page for a top-up: waiting, done, cancelled, failed.
- **G-K3** Checkout: credit covers all; credit + card; credit + at the desk; limit holding back the deposit; `CREDIT_CHANGED`; resume with credit in it. Booking detail: paid by credit, mixed. Debt notice with "Zaplatit z kreditu".
- **G-K4** Account: entries of every kind, with the payout's document link.
- **G-K5** `TakePaymentDialog` with the credit tile: credit alone, credit + cash with change, `CREDIT_INSUFFICIENT`, anonymised without it. `TopUpDialog`: presets only, custom refused, off, saved with the receipt link, `COMPANY_INCOMPLETE`.
- **G-K6** Customer card row, drawer, `PayoutDialog` (rounded cash; terminal; no permission means no action), restore confirmation; the panel's figure; the customer list's column.
- **G-K7** "Produkty · Kredit" autosave states, off states, range error; activity "Platba kreditem".
- **G-K8** "Platby dne" with "Z kreditu", a top-up row, a payout row; "Vrácení" with a payout.
- **G-K9** Mail `credit_expiry_warning` in both themes. PDF frames on `screen-billing-documents`: top-up receipt, credit-paid receipt, payout credit note.
- **G-K10** Erasure: self-service blocked by credit (payout on, off), admin with `acceptCredit`, and the customer card's "Vyplatit" first.

### 11.3 Copy (binding; cs + en; `{…}` values; neutral)
- Expiry caption: "Kredit propadne {n} měsíců po vaší poslední návštěvě nebo pohybu na kreditu, teď {date}. 30 dní předem vás upozorníme e-mailem."
- Payout caption: on "Nevyčerpaný kredit vám vyplatíme na recepci."; off "Kredit lze použít jen na služby centra."
- Top-up: "Dobít", "Jiná částka", "Od {min} do {max}", "nový zůstatek {amount}", "Dobít {amount}". No gateway: "Dobít kredit můžete na recepci."
- Mail: subject "Kredit u {centre} propadne {date}". Body per §2.8.
- `errors.CREDIT_CHANGED`: "Zůstatek kreditu se změnil. Zkontrolujte částku." `errors.CREDIT_INSUFFICIENT`: "Na kreditu je k dispozici jen {amount}." `errors.CREDIT_PAYOUT_OFF`: "Toto centrum kredit nevyplácí."
- Refund status for a payout: "Vráceno" (owner's rule for non-gateway tenders).
- **Never:** "bonus", "výhoda", "ušetříte", a promised payout where the setting is off, a promised date for a gateway refund, a claim about what the law says.
- All `errors.<CODE>` in cs and en.

**Checklist (strict):** tokens only; `--mui-*` asserted on the top-up button, the balance figure and an entry's amount; ≥ 44 px on chips, tiles, rows; skeleton after 300 ms; every figure from the server, except the display-only "nový zůstatek"; every string through `t()`; the custom amount per `numberInput.ts`; drawers and dropdowns on the raised surface.

## 12. Tests per risk

**Risk level: high (money, permissions, personal data, migrations).** Every line below is in the plan under its task. Reference: payments §11.1's helpers (`expectSignedIn`, `expectStaffProtected`, `expectSupportProtected`, `expectForeignCentre404`).

| Risk | Tests |
|---|---|
| **A balance that is wrong** | Each row of §5 and each worked example, case by case, with balances and the zero-sum read; A, B, C, D, E, F, G, H as named tests |
| **Credit below zero** | Two parallel spends on pg: one 201, one 409, neither a 500; the guard itself exercised by a direct write on pg (`expectRefusedAtCommit`) |
| **A reservation that traps or loses money** | Every exit: gateway cancel, fail, 8 days, late money, paid. `available` before and after each. Spending during a live payment is refused above `available`. Shortfall at `PAID` → whole refund, no half-confirmation. Parallel `/pay` on pg |
| **The order of charge and allocation** | An online top-up ends with credit up and no refund row; a duplicate push posts once; `PAID` after a local `cancelled` credits |
| **Refunds of credit money** | Credit money never goes to a tender, whatever the target; the customer may cancel a credit-paid booking when `original_method` is the policy; the walk on 300 + 100 with a fee; manual refund of a credit `Payment` |
| **Refunding a top-up** | Cash and gateway; spent in part → 409 with the figure; `failed` restores credit; `accepted → failed` restores credit; `target: credit` → 400 |
| **Payout** | Setting off → 409; no permission → 403 on the route; rounding per F, drawer net; a credit note with one line and no VAT; `expectedMinor` stale → 409; replay by `clientRequestId` returns the first; reservation left out |
| **Expiry takes money it should not** | Each row of §2.8's table; no warning → none; warning `failed` or `pending` → none; warning 29 days old → none; a visit, a top-up, a future booking each move the date; a rule shortened; no e-mail never; anonymised, merged, `prelive` and suspended skipped; idempotent on a second run; DST and month-end dates in centre time; a stale warning ends `skipped / stale`; restore once, then 409 |
| **Deposit** | Limit on: spendable is above the deposit, full credit refused below it, debt payment ignores it, desk ignores it, parallel checkouts cannot both pass; reservation counts against it |
| **BKG-13** | 100 against 400 → 100 drawn, 300 owed, still blocked; a debt across orders, oldest first; `expectedMinor` |
| **Amount rule** | Each preset; in range; out of range; off; fractions; cash never rounds; sever presets only |
| **Test money** | Going live voids the unspent, leaves documents, stamps once; live → test → live voids only the new; a void on a merged profile |
| **CRD-3, XC-3** | Same person, two centres, two balances; foreign ids 404; another customer's order 404 |
| **Erasure and copy** | Each mode with a balance; `acceptCredit` posts nothing and the figures stay equal; expiry skips it; the job's count equals what it processes with a balance excluded; `export-canary`; balance in the copy; a live reservation is `pending_payment` |
| **Merge** | Reservation through merged ids; top-up charged after a merge lands on the survivor; anchor through merged ids |
| **Import** | `opening_balance` at `as_of` sets the anchor; `prelive` writes nothing; spending after go-live; delta refused after a spend |
| **Documents** | Top-up receipt with no VAT row for a VAT payer; a credit receipt with VAT rows; no mail for a credit tender; one mail for a top-up; a test-mode top-up gets `TEST-…` |
| **Daily** | Credit outside the drawer and online; a top-up under its method; a payout in `cashOut`; a refund to credit moves nothing; rows and sums agree |
| **Security** | `expectSignedIn` on all `/me`; `expectStaffProtected` and 403 reception on admin routes; `expectSupportProtected`: an active grant → 404; whitelist 400s: `tender: gateway` on desk top-up, `amountMinor` on `credit-spend`, a client amount on `/me/debts/credit-spend`, a negative or fractional amount; `onlineBlocked` refuses a top-up; canary: no name or e-mail in a log, an outbox payload or an audit value |
| **Performance** | `/me/wallet/entries` and the expiry walk: fixed reads; a pg budget with `volume.ts`, 300 ms for the entries page; `creditAvailable` on the hot path uses the partial index |

## 13. Review focus

- `available`, not `balance`, on every path that takes credit down; `balance` only for display and the erasure blocker.
- The credit lock before any balance read on those paths; order locks first.
- No external call in a transaction, on the top-up route too.
- `charge` before allocation; nothing posted before `PAID`.
- A refund of credit money can never reach a cash or gateway tender.
- Every reversal in pairs on a top-up order.
- No expiry without a sent warning for the current `expiresOn`.
- `acceptCredit` and the job move no money.
- No name on a ledger row, a payload or an audit value; `updatedBy` handled by the existing step.
- Copy promises what the system does: `payoutAllowed`, `topUp.online`, `expiryMonths` each decide a sentence.
- No "bonus", no KPI tile, no explainer card; chips only for presets; `numberInput.ts` on every amount.
- `Tender.credit` left out of `Payment`-based income figures.

## 14. The cases most likely to bite

1. **Surplus eats a top-up.** Allocate before `charge` and the money finds nothing owed, so the general rule sends it back. Everything looks fine in the mail and the gateway.
2. **A failed refund on a top-up reverses half.** T6 reverses the `refund` only; the customer loses the credit with no money back. Silent until a customer calls.
3. **Test money crossing into live.** No test fails unless one is written, because nothing else tells test credit from real.
4. **The not-below-zero trigger as a user-facing error.** A missed lock gives a 500 at COMMIT on pg and a silent rollback on PGlite: missing rows and no throw, as T0 found.
5. **A reservation forgotten in one reader.** Payout paying out reserved money, or the deposit counting it twice. Everything goes through `creditAvailable`.
6. **Expiry during an import.** `prelive` must write nothing, or the delta step blocks and customers get mail.
7. **A shortened rule.** Without the sent-warning proof, one settings change would expire every balance overnight.
8. **Charge-part debt plus credit.** T1 made played unpaid bookings debt, so seeded customers may have both. A credit spend on a debt must go through the same rows `owedPastDue` sums, or the block will not clear.
9. **`Number.isSafeInteger` on a big balance:** `BigInt` in SQL, a safe integer in code. The settings cap at 10 000 000 minor per amount, and `balances.ts` asserts.
10. **A credit `Payment` beside a test payment.** Its `testMode` must be pinned from the active account (§2.9), or a test burns a live series number.
11. **Two receipts, two mails.** Skipped by the predicate; a test proves it, since a customer would otherwise get "Platbu jsme přijali" for money they already had.
12. **Debt notice wording** where online payment is unavailable: "Zaplatit z kreditu" still works without a gateway, as credit needs none. A centre with no gateway can still take credit online.
13. **`GET /me/wallet` for a staff member without a profile:** 404 `PROFILE_NOT_FOUND`, as other `/me` routes; the tab bar only shows for customers.

## 15. Questions for the owner

None. The calls below are overrulable, and the legal points go to §16.

### 15.1 Architect's calls (recorded, overrulable; the owner delegated these on 2026-10-31)
1. Spending is a `Payment` with `Tender.credit`, and a credit-paid receipt exists. *Reason:* one path for parts, documents and refunds.
2. Top-up and payout are orders. *Reason:* ERD Choice 4.
3. Reservation by column, posted at `PAID`. *Reason:* no exit path to forget.
4. Online draw is automatic from the tile, no amount typed; the desk types one. *Reason:* one tap online; reception splits as asked.
5. The deposit is held at online checkout. *Reason:* "holding" means it is still there afterwards.
6. A fee is not drawn automatically (Q5). *Reason:* taking money needs an act by the customer until a lawyer says otherwise.
7. Expiry is off by default, with one date per customer. *Reason:* safe default; the spec's rule names no lots.
8. The anchor counts a credit movement and a future booking, not only a visit. *Reason:* a top-up today must not lapse tomorrow.
9. No expiry without a sent warning, so no e-mail means no expiry. *Reason:* the wallet promises the warning.
10. Payout default off, as drawn; whole balance only. *Reason:* no partial need stated.
11. A refund of a top-up does not depend on the payout setting. *Reason:* a mistyped cash amount must be correctable in any centre.
12. Restore of an expiry, centre admin only. *Reason:* otherwise staff would fake a top-up.
13. No manual credit grant. *Reason:* owner's stance on free credit, CRD-4.
14. Top-ups are whole currency units, and off until configured. *Reason:* no cash rounding at all; no false promise on a new centre.
15. Test credit is voided at the live switch. *Reason:* a test payment must never pay for a live booking.
16. `acceptCredit` moves no money, and the nightly job skips a positive balance (Q7). *Reason:* GDPR §2.3.1's "must not move money silently".
17. No mail for a credit-tender receipt; no mail on the expiry itself. *Reason:* no "we received" for money already held; the spec asks for the warning only.
18. API allows a debtor to top up; the wallet shows the debt first, as drawn. *Reason:* new credit is a way to pay the debt.

## 16. For the accountant and the lawyer (blocks going live, not building)

Nothing here is asserted as law. Each question has a safe default and a place in the code where the answer goes.

| # | For | Question | What the build does until answered | Where it changes |
|---|---|---|---|---|
| Q1 | Accountant | **VAT timing, CZ and SK.** Is a top-up a taxable prepayment, a voucher (single or multi-purpose), or neither? VAT at top-up or at spend? | No VAT at top-up (`vatRateBp: 0`, no VAT row); VAT at spend, from the booking's lines | `CreditTopUps.create`, `documentLines`, `templateVersion` |
| Q2 | Accountant | **Which document** at top-up, and at spend? Is a receipt with no VAT row at top-up acceptable? Is a credit-paid receipt right, and should it reference the top-up? May a top-up have an invoice? | A receipt each; invoice on request; no cross-reference | `BillingService`, template |
| Q3 | Lawyer | **May unused prepaid credit expire at all** in CZ and SK, and how long must it last at the least? Is the 30-day e-mail enough? Must the centre's terms state the rule? Does expiry end the claim, or only the system's balance? | Off by default; 3–120 months if on; warning proved; restorable | `credit-rules.ts`, the settings range, centre's terms |
| Q4 | Lawyer | A customer with **no e-mail**: is expiry without notice possible, or is another notice required? | Never expires | `expiryAction` |
| Q5 | Lawyer | **May a fee be taken from credit automatically** under the centre's terms? Is holding a deposit under BKG-7 a security that needs its own wording? | No automatic draw; an explicit tap | `CreditSpendService`, `bookingNoShow` |
| Q6 | Lawyer | **Payout:** may a centre refuse to pay out unused credit? Does it differ for money from a refund (the customer's own, forced to credit by policy) and from a top-up? When does the claim lapse? | The centre's setting, off by default. Refund of a top-up always possible. Refund-to-credit money is treated as balance | `creditPayoutAllowed`, policy default (BKG-6) |
| Q7 | Lawyer | **Erasure with money:** may a profile be anonymised while the centre owes that person money? Is it a contractual ground to keep the data? What should a centre do with a balance nobody can claim? | Self-service refused; admin may accept, money unposted; nightly job skips | `inactiveProfilesWhere`, `acceptCredit`, a later posting |
| Q8 | Lawyer | **Online top-up as a distance contract:** does a right of withdrawal apply (usually not to dated leisure services, but credit is not dated)? Which pre-contract information must the wallet show? | Refund through staff on request; no self-service withdrawal; nothing claimed in copy | Wallet, terms |
| Q9 | Lawyer | **Payment-services regulation:** does a credit usable only at one centre fall within a limited-network or similar exemption in CZ and SK? Is there a threshold, and any AML point on cash top-ups? | One centre only (CRD-3), a range set by the centre, no operator holding of money (PAY-1) | Settings cap |
| Q10 | Accountant | **Breakage:** when and how is expired credit income for the centre, with what VAT? Is `credit_breakage` enough as a subledger figure? | Posted to `credit_breakage`; no document | Expiry, P5 reporting |
| Q11 | Accountant | **Payout document:** is a credit note with a single line, no original document and no VAT right, or is a cash voucher (výdajový doklad) wanted? | Credit note from the `credit_note` series | `issueCreditNote`, template |
| Q12 | Accountant | **Refund to credit** (payments §17 item 6): a credit note, or a change in a prepayment? And a refund of credit-paid money, which never left? | Credit note for every refund (the payments' safe side) | `issueCreditNote` |
| Q13 | Accountant | **Opening balances at migration:** can a centre's imported credit carry its old VAT treatment, and which? | Same as Q1, from cutover | Import step |
| Q14 | Both | **Slovak centres:** eKasa on a desk top-up (payments §17 item 4 applies). Do top-ups count as a sale for it? | Records only; a Slovak centre stays out of desk payments until answered | Go-live checklist |
| Q15 | Lawyer | **What must the centre's terms say about credit**, and who writes them? | The wallet states the rule; `/terms` is the centre's own text | Centre's terms, onboarding checklist |

## 17. ADR drafts (draft, number at wiki-sync)

- **ADR-A — Credit spending is a tender.** A credit draw is a `Payment` with `Tender.credit`, posted as `credit_spend`; the receipt, parts, replay and refund walk are the existing ones. Credit money always returns to credit. Amends the ERD's `Payment` as "one sum by one tender". Refines ADR-0005 and the payments §2.4 model. *Why:* a second path for the same facts would drift.
- **ADR-B — Top-ups and payouts are orders.** A top-up is an order with a `credit_top_up` line, charged only when the money arrives, charge before allocation. A payout is a `credit_payout` order with a `Refund`, reason `credit_payout`. Implements ERD Choice 4. *Why:* documents, daily summary and audit need nothing new.
- **ADR-C — Reservation by a live payment.** `Payment.creditReservedMinor` counts against `creditAvailable` while the payment is live; nothing is posted until `PAID`; a shortfall returns the whole payment. Extends the hold rule (payments ADR-D). *Why:* no exit path can forget a release.
- **ADR-D — Credit expiry.** Off by default; one date per customer from a composite anchor (played or future booking, check-in, credit movement); the warning must be sent at least 30 days earlier for the current date; posted to `credit_breakage`; restorable once, whole, by a centre admin. Implements CRD-5; extends ADR-0057. *Why:* the promise on the wallet is the rule, whatever the settings do.
- **ADR-E — Erasure does not move credit.** A positive balance blocks self-service; an admin's acceptance leaves it as an anonymous figure; the nightly job skips such a profile; expiry skips an anonymised one. Refines GDPR §2.3.1, §7.1 and payments §7.4. *Why:* nobody should lose money because of a data job, and money must not move silently.
- **ADR-F — Test credit ends at the live switch.** A test-mode top-up posts real entries; going live reverses what is unspent, in the switch's transaction. Extends payments P9 and ADR-G. *Why:* a test payment must never pay for a live booking.

## 18. Open questions

**This card closes:** Online sale paths must call `onlineBlocked` (for credit); merge steps for later data (credit: discharged by T2 and §8.4); "v1 copy that reads oddly" (for credit; the online lines by payments); "Credit expiry when the source states a date of its own" (migration).

**New:**
- **Deployment entry** `credit-expiry` (daily). Owner: hosting.
- **A credit-liability figure** for a centre (Σ balances): the accounting need is real, but it would be a KPI on a screen. Export or P5 report. Owner: P5.
- **Reconciling `gateway_clearing`** gains top-ups; unchanged otherwise. Owner: P5.
- **Family and camps:** whose balance pays for a family member (XC-25). Owner: P4.

**Accountant and lawyer:** §16, the card's "VAT" line and spec §11 item 9 point there.

## Card update for `/wiki-sync`

- **Status:** Discovery → In progress when `/team-lead` locks the plan; link the LOCKED plan doc.
- **Mockup anchors:** add `screen-admin-products`, `screen-reception-customer-card`, `screen-booking-checkout`, `screen-reception-daily-payments`, `screen-billing-documents`, `screen-email-payments`; G-K1–G-K10 once drawn.
- **API surface:** replace the indicative list with §4.
- **ADRs affecting this feature:** drafts A–F once landed, plus ADR-0005, ADR-0046, ADR-0053, ADR-0057, ADR-0060, ADR-0064.
- **Binding invariants:**
  - A balance is a query; nothing edits it; no staff action creates credit without money, except the restore of an expiry.
  - Credit is per profile, per centre.
  - Everything that takes credit down locks the account first and reads `available`.
  - Nothing is posted for a gateway top-up or credit draw before `PAID`.
  - Credit money returns to credit, never to a tender.
  - No expiry without a sent warning for the current date.
  - An erasure moves no credit.
  - Test credit does not survive going live.
  - Copy states only what the centre's settings make true.
- **Seed lines:** as §10; the card's Eva "0 CZK at Sever" line moves to `test-customer` (M3).
- **Open questions:** the card's "VAT:" stub resolves to §16.
- **Also on `payments`:** §7.9's credit line is discharged. **On `customer-data-gdpr`:** the credit blocker is T7's, and its use is §8.3. **On `data-migration`:** §7.7 is discharged per §8.5. **On `customers`:** D5 ends.
- **Notes:** ERD Choices 98–102.
