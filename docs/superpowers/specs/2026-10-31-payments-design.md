# Payments — design (2026-10-31)

Card: `.wiki/features/payments.md`. Effective fidelity: **strict** (card `inherit`, CLAUDE.md `VISUAL_FIDELITY: strict`). ERD: `docs/erd.md` (Approved 2026-10-29), diagram 4. Designs this one builds on and never redesigns: `2026-10-30-customer-booking-design.md` (holds, `SETTLEMENT`, §7.1 posting contract, §18.5; "booking §n"), `2026-10-30-reception-calendar-design.md` (fees, move, panel; "calendar §n"), `2026-10-30-check-in-design.md` (reasons, `completeIfDone`; "check-in §n"), `2026-10-31-benefit-cards-design.md` ("benefit §n"), `2026-10-31-notifications-design.md` ("notifications §n"), `2026-10-31-customer-data-gdpr-design.md` ("GDPR §n"), `2026-10-31-centre-administration-design.md` (ADM-4 §2.5, tasks P2-T1–P2-T3; "admin §n").

**Owner's decision:** online payment through Comgate and desk payments land together, on one ledger. The bank's card terminal stays unconnected: reception records "paid by card" (PAY-2).

**Nobody is contacted and no merchant account is needed.** Everything is built and tested against our own fake gateway (§2.9). §2.8 lists what the public Comgate documentation states and what it does not. No question needs the owner (§14). The legal unknowns are on the accountant's list (§17), and they block going live, not building.

## 1. Intent, goals, non-goals

**Intent.** A customer pays for a court online and the booking confirms by itself. Reception records cash and the terminal in two taps and can reconcile the drawer. A refused refund becomes a real refund. Every crown of it is an append-only ledger entry, a numbered document and a line in an audit log.

**In scope**
- **Ledger core** (ADR-0005) and the `LedgerSettlement` binding that replaces `InterimSettlement` (ADR-0053), honouring every posting contract already recorded (§2.3).
- **PAY-1, XC-9, XC-13** a provider-neutral gateway port, the Comgate adapter, the hosted page, exactly-once notifications.
- **PAY-6** Google Pay and Apple Pay at checkout, through Comgate's documented redirect methods (§2.8, D1).
- **PAY-2** desk recording, including debts and anonymised profiles.
- **PAY-3, XC-11** refunds: gateway, cash, terminal, credit. Move, cancel and no-show stop answering `REFUND_UNAVAILABLE`.
- **PAY-4, TEN-5, NOT-2** receipts, invoices, credit notes, number series, PDF, e-mail.
- **PAY-5** the daily summary.
- **ADM-4** P2-T1–P2-T3 (admin §2.5, refined in §2.10).
- **BKG-3** `Activity.paymentMethods` for the gateway; **BKG-5, BKG-13** paying a pay-later booking or a debt online; **BEN-2** an online remainder.

**Out of scope (owner card)**
- Wallet screen, top-ups, spending credit, expiry, payout [credit]. This card only makes credit *receivable* through a refund, so `creditBalance` is real from here on (§2.7).
- Passes, vouchers and codes as tenders [passes-memberships-vouchers]; the ledger kinds and `Refund` walk leave room for them.
- Connecting the bank terminal, recurring payments (MEM-2), daily closing and Comgate statement reconciliation (P5), eKasa (P5), Stripe (a second adapter).
- A second currency per centre (ADR-0046).

## 2. Domain model

### 2.1 Ledger (`src/sales/ledger/`)
Double entry (ADR-0005), amounts `BigInt`, **debit positive**, every transaction sums to zero, in the same database transaction as its cause (XC-10). A balance is always a query.

| Account kind | Owner | Natural balance | Created |
|---|---|---|---|
| `order` | one `Order` | positive = owed, negative = overpaid | on first posting |
| `customer_credit` | one profile | negative = the centre owes the customer | on first posting |
| `benefit_provider` | one provider | positive = the provider owes the centre | on first posting |
| `revenue`, `gateway_clearing`, `cash`, `card_terminal`, `write_off`, `cash_rounding` (new) | the centre | — | on first posting, one per kind |

The ledger is **an operational subledger, not the centre's accounts**. `revenue` means "charged through this system", nothing more (§17).

**Two refinements of the approved model (ERD Choices 88, 89):**
1. **Order-account entries carry `bookingId` as well as `orderDuePartId`.** §18.5's allocation ("in display order, each up to its line sum") is done **once, at posting**, and stored as a fact. A later move or sibling cancel never re-walks history. Without this, moving court A up in a paid two-court order would make court B look partly unpaid.
2. **System accounts are never versioned or locked.** ADR-0005's optimistic `version` on `revenue` or `cash` would make two parallel payments at one centre answer 409. Only owner accounts (`order`, `customer_credit`, later `gift_voucher`, `pass`) bump `version`. Orders are also serialised by the existing `lockOrder`.

**DB guards (hand-SQL, §3.2):** a deferred constraint trigger refuses a transaction that does not sum to zero; another refuses a `customer_credit` account whose sum goes above 0 (credit below zero, BKG-13); `bts_app` has no UPDATE or DELETE on `ledger_transaction` or `ledger_entry`. `bts_platform` keeps its rights: **a restore brings orders and ledger back as one unit**, and Choice 60 forbids an append-only table from referencing a table the restore deletes from.

### 2.2 What each read means (`LedgerSettlement`, the `SETTLEMENT` binding)
`settled` kinds: `payment`, `refund`, `benefit_settlement`, and later `credit_spend`, `voucher_redeem`, `pass_settlement`. Reversals are the same kind with opposite signs, so a sum is always right.

| Port method | Query over the order account |
|---|---|
| `settled(orderIds)`, `settledByBooking(ids)` | −Σ entries of the settled kinds, by order or by `bookingId`. So a cancelled booking with a kept fee reads the fee. |
| `outstandingByBooking(ids)` **(new)** | max(0, Σ all entries of the booking). Exact after write-downs. Used only for ended bookings, in `ReceptionBookingMapper` and `MyBookingsMapper`; active bookings keep `total − settled`, which equals it. |
| `owedPastDueOf(profileIds, now)` | One statement: group entries by `(profile, due part, booking)`, `p.due_at ≤ now`, `HAVING Σ > 0`, excluding bookings with a `BenefitCardUse` whose `coveredMinor` is null (benefit §7.1). Overpaying one part never covers another. `owedPastDue` calls it. |
| `outstandingPastDue(profile, now)` | The same rows folded per due part; Σ = `owedPastDue`. |
| `otherDebtMany(items, now)` | The same rows, leaving out the rows of `bookingId` itself. |
| `creditBalance(profile)` | −Σ of the `customer_credit` account; 0 without one. |
| `canRefund`, `refund` | §2.7. |

**`owedPastDue` now counts charge parts** (ERD Choice 5, open question "played, unpaid pay-later"): a played unpaid booking and a desk "Zaplatit teď" left unpaid are debts. `OrderDuePart.amountMinor` stays the plan; **the ledger is what is owed**. That is the answer to "the charge part after a sibling cancel": the plan stays, the ledger writes the booking's share down, and the debt follows the ledger. `CustomerBookingsReader.outstanding` gains charge parts (it assumes a fee line today).

An order with no account (nothing posted: dev leftovers, held orders) reads settled 0 and owed 0. `OrderStatus.settled` is never written: a stored "paid" flag beside a ledger is a second source of truth, and `endedOrderWhere` needs `open`.

### 2.3 Postings (the recorded contracts, made exact)
Notation: `T` the booking's total (`TOTAL_LINE_KINDS`), `S` settled on it before the action, `F` the fee, `R = max(0, S − F)` the refund, `D = F − min(F, S)` the debt. All entries on the order carry the booking and part.

| Cause | Kind | Dr | Cr | Part |
|---|---|---|---|---|
| `bookingConfirmed` | `order_charge` | order, one entry per booking (Σ its lines; asserted = `totalMinor`) | revenue | charge |
| Payment in (allocation §2.4) | `payment` | `gateway_clearing` / `cash` / `card_terminal`; `cash_rounding` if rounded down | order, per part and booking; `cash_rounding` if rounded up | as allocated |
| `bookingCancelled`, `bookingNoShow` | `order_adjustment` (new) | revenue `W`; order `D` | order `W`; revenue `D` | `W` on charge, `D` on fee |
| `bookingMoved` delta > 0 | `order_adjustment` | order | revenue | charge |
| `bookingMoved` delta < 0 | `order_adjustment` | revenue | order | charge |
| `refund` to credit | `refund` | order | `customer_credit` | where it was settled |
| `refund` to original | `refund` | order | `gateway_clearing` / `cash` / `card_terminal` | where it was settled |
| Gateway refund failed | `refund`, opposite signs | — | — | — |
| `benefitCardsConfirmed` | `benefit_settlement` | `benefit_provider` | order | charge |
| `benefitCardsUndone` | `benefit_settlement`, opposite signs | — | — | — |
| Debt written off (§2.11) | `fee_waiver` | `write_off` | order | that part |

**The write-down.** `W = T − (S − R) = T − min(S, F)`. `cancelCore` already calls `refund` before `bookingCancelled`, so the hook reads `S − R` as the booking's current settled amount. Check: order balance after = `T − S + R − W + D = D`, and revenue kept = `T − W + D = F`, in every case, a fixed fee above the total included. `W` is posted with its sign (negative only if the booking was overpaid). Expired holds post nothing: `order_charge` is written only at confirmation. A `W` and `D` of 0 write no transaction.

**Port changes (additive):** `bookingMoved` and `bookingNoShow` gain `bookingId`; `refund` and `canRefund` gain `initiator` (§2.7); `outstandingByBooking` is new.

### 2.4 `Payment` and `PaymentPart`
**The ERD's `Payment → one order, one due part` cannot hold** (Choice 90): the desk dialog takes one cash sum for a booking plus a debt on another order (`screen-reception-payment`), and BKG-13's online debt payment is one Comgate transaction across orders. So: `Payment` is one sum of money by one tender, with `PaymentPart` rows naming where it goes. The ledger entries are written from the parts.

- **Status:** `created` → `pending` → `paid` | `cancelled` | `failed`. Desk payments are born `paid`.
- **Allocation at posting.** Parts name a part and, for a charge, a booking. Courts in display order, each up to its outstanding (§18.5).
- **Receipt:** one per `Payment`, so a cash + terminal split is two payments and two receipts in one request.
- **A refund never reduces `Payment.amountMinor`**: refundable = amount − Σ non-failed `Refund` of that payment.

### 2.5 Paying a held order, and the hold (BKG-4, XC-12, open question "holds while a gateway payment is pending")
The facts: Comgate's `expirationTime` is **30 minutes at the least**, our hold is 15 by default. So a hold must grow when a payment starts, or a customer can pay for an expired court.

`POST /bookings/orders/:orderId/pay` (manual tenant transaction, three steps; no connection held during the gateway call). The controller is in `src/payments/`, because booking must not import payments (§8). It calls `BookingPaymentService.prepare` (`src/booking/bookings/booking-payment.service.ts`, sharing `confirm`'s checks), and the booking module reads `Payment` only through Prisma for its guards:
1. **Prepare**, in `TenantDb.run`: every check `confirm` runs (eligibility incl. `onlineBlocked`, windows, `remainderMethods` includes `gateway`, terms, fingerprint, coverage), order locked, no other live payment (409 `PAYMENT_IN_PROGRESS`), at most **3 attempts per order** (409 `PAYMENT_ATTEMPTS_EXCEEDED`). Writes: the draft with the chosen add-ons (`replaceDraft`), `dueAt` = last end; bookings stay `held`, `holdExpiresAt = max(current, now + 35 min)`, `version + 1`; a `Payment` `created` with `heldOrderId`, the remainder as amount, `checkoutSnapshot` (cards as allocated: ids, counts, minor amounts; no personal data), parts.
2. **Create at the gateway** with `expirationTime 30m`, `dynamicExpiration false`, outside any transaction.
3. **Record** `providerTransactionId`, `redirectUrl`, `pending`. A gateway failure sets `failed` and answers 502 `GATEWAY_UNAVAILABLE`; the hold stays, and the customer retries or chooses another way.

- **While a payment is live:** `replaceDraft`, `confirm` and `DELETE …/hold` refuse with 409 `PAYMENT_IN_PROGRESS`, and `GET /bookings/orders/:id` answers `pendingPayment` with the stored draft instead of re-quoting, so a reload resumes.
- **Cancelled at the gateway** (button, or expiry): `holdExpiresAt = min(current, now + 10 min)`, enough to retry or pick the desk.
- **A hold still expires by the clock alone.** Lazy expiry, the sweep and `effectiveStatus` stay exactly as they are (ADR-0052). The 5-minute margin makes the late case rare, not impossible.

**On `PAID`, in one transaction (`applyPaid`, §5.3):** order locked; if every booking of `heldOrderId` is stored `held`, even past its time (it still holds the constraint, nobody took the court), then: `benefitCards.declare` from the snapshot; `booking.update` to the settled status (§2.6) with `payLater` = cards pending, `holdExpiresAt` null; events; `booking_confirmed` outbox row; `bookingConfirmed`; the payment posting; receipt; `BookingTouch`. **No re-quote:** the customer paid the amount shown (PRC-7).

**Late money (architect's call 3).** If a booking of that order is no longer `held`, nothing is revived: the payment is posted, and the whole amount goes straight back as a system refund, reason `payment_too_late`. Reviving would need a re-check of the court, a reopened order and a second confirmation path for a rare race. **General rule: online money that finds nothing left to settle goes back automatically.** The same rule refunds the surplus when a debt was paid at the desk while its online payment was in flight. Desk recording never has a surplus, because it is checked under the lock and refused (409 `NOTHING_DUE`).

### 2.6 Booking status follows the money (`src/booking/settlement/booking-settlement.service.ts`)
Sales must not import booking (`sales-not-to-booking`), so the booking module owns this and joins its public surface: `syncPaid(tx, bookingIds, actor, now)`.
- `confirmed_unpaid` with settled ≥ total → `confirmed_paid`; `confirmed_paid` with settled < total → `confirmed_unpaid` (a move up, an undone recording). Version-checked, `BookingEvent status_changed`, `BookingTouch.touch`. `checked_in` and `completed` keep their status.
- After every settlement it calls `BookingCompletionService.completeIfDone` (check-in §7.3), which also closes the "every pay-later booking needs the desk" follow-up.
- Called from `applyPaid`, desk recording, a move, a benefit undo and a recording-error refund.

### 2.7 Refunds (PAY-3, XC-11; `src/sales/refunds/`, sending in `src/payments/refunds/`)
**Who.** Staff: the centre admin or `canRefund` (`assertMayRefund`, beside `assertMayExport`). A customer's own cancellation: the policy's automatic refund, `initiator: customer`; the permission is the rule for people refunding others (calendar §2.5 has already worked this way). The system: only `payment_too_late` and `surplus`. **Logged:** who, when, how much, why, in `Refund` plus an `AuditLogEntry` (`money`, amounts and reason code).

**Why is a dropdown, not free text (closes admin §16's open question).** `RefundReason`: `closure`, `customer_request`, `service_problem`, `price_change`, `recording_error`, `other`; system-only `customer_cancelled`, `payment_too_late`, `surplus`. `other` requires `note` (≤ 200). The note lives only on the mutable `Refund.note`, is cleared by erasure, and never reaches the append-only audit entry (`hasNote: true`). A person's name in an append-only row is thereby impossible.

**Target and split.** `target` comes from the policy; staff may change it in the dialog. `original_method` walks the settled money newest first and writes **one `Refund` per payment**:

| Paid by | Tender | Status at once | Who may do it |
|---|---|---|---|
| Gateway | `gateway` | `pending`, sent by the worker | staff, customer, system |
| Cash | `cash` | `accepted` (handed over) | staff present only |
| Terminal | `card_terminal` | `accepted` (done on the bank's terminal, recorded here) | staff present only |
| Credit target | none | `accepted` | staff, customer |

A benefit-card settlement is never refundable: the money is the provider's. It cannot arise today (a confirmed use means `checked_in`, which cannot be cancelled); the walk asserts it.

**`canRefund`** decides the existing preview reason `refund_unavailable`:
- Credit: true, unless the profile is anonymised (a balance nobody can use).
- Original method: true if all of it is gateway money; **for a customer false when any of it was paid at the desk**, because nobody can hand cash back through a web page. They get today's "cancel at the reception", which remains true. For staff, true. Rare: the default target is credit (BKG-6).

**Sending never happens inside a booking's transaction.** `refund` writes the `Refund` (`pending`) and the ledger entry; the worker (§5.5) sends.

| Status | Means | Next |
|---|---|---|
| `pending` | Written, not sent | Worker claims it |
| `sending` | Claim committed, call in progress | `accepted`, `failed`, `needs_check` |
| `accepted` | **The gateway accepted the request.** Not "the money arrived" | Final here. Comgate reports later failures by e-mail to the merchant only (§2.8) |
| `needs_check` | Unknown outcome: a timeout, a 5xx, a crash during `sending` | A person checks the Comgate portal and resolves it |
| `failed` | Refused, or resolved as not done | Reversal posted, money shows as overpaid, staff issue a new refund |

**No automatic retry after an ambiguous result:** Comgate's `refId` is not unique and its API has no refund status, so a retry can pay twice. Only a failure proven pre-send (connection refused, DNS) goes back to `pending`, at most 5 times.

**`POST /refunds/:id/resolve`** `{ outcome: accepted | failed }`, from `needs_check`. `failed` is also allowed from `accepted`: Comgate reports a later rejection only by e-mail to the merchant, so a person must be able to record it. Otherwise 409 `REFUND_NOT_RESOLVABLE`. Refund permission; audited.

**Manual refund** `POST /payments/:paymentId/refunds`, up to the payment's refundable amount:
- On an active booking (`confirmed_*`, `checked_in`) the amount is outstanding again, and the status syncs. This is **the correction for a mistyped desk payment**, reason `recording_error`. No separate void, no edited row.
- On an ended booking or a fee, the same amount is also written down (`order_adjustment`), so **a refund never creates a debt**. That is the goodwill case.
- Re-issuing after a `failed` refund is the same route.

**Credit (next card).** `refund` to credit posts to `customer_credit`, so `creditBalance`, the customer card and BKG-7's deposit become real now. Three things must therefore land here rather than with credit: a `profile_merge` step (§7.5), the erasure blocker `credit` (§7.4), and a true line in the refund e-mail. Spending and the wallet come with the credit card, and both P2 cards ship before any live centre (spec §9). Copy says "na kredit", which is true, and offers no screen.

### 2.8 Comgate: what is verified, what is not (`src/apis/comgate/`)
Read 2026-10-31. Nobody at Comgate was contacted. Sources: `apidoc.comgate.cz/en/api/rest/`, `/en/push-notifikace`, `/en/zabezpeceni`, `/en/faq`, `/en/stavy-plateb`, `/en/applepay-a-googlepay`, `/en/checkout/pozadavky`; `help.comgate.eu/docs/refundace.md`, `expirace-plateb.md`, `en/about-payment-methods`; `payments.comgate.cz/ips-v4`.

**Verified from public documentation**
- REST v2.0, base `https://payments.comgate.cz/v2.0/`, Basic auth `merchant:secret`, JSON.
- `POST payment.json`: `price`, `curr`, `label` (**1–16 characters**), `refId`, `method`, `fullName`, `email` or `phone` required; optional `test`, `country`, `lang`, `expirationTime` (**30 minutes to 7 days**), `dynamicExpiration`, `url_paid`, `url_cancelled`, `url_pending`, `enableApplePayGooglePay`. Answer: `code`, `message`, `transId`, `redirect`.
- `GET payment/transId/{id}.json`: `test`, `price`, `curr`, `refId`, `status` ∈ `PENDING`, `PAID`, `CANCELLED`, `AUTHORIZED`. `PAID` and `CANCELLED` are final. `DELETE` the same path cancels (1400 if it cannot).
- `POST refund.json`: `transId`, `amount`, optional `test`, `refId` **(not unique)**. Answer `code`, `message`; 1401 cancelled payment, 1402 too much. Partial refunds unlimited up to the original. A test payment takes only a test refund.
- `GET method.json` lists the account's methods.
- **Refunds are asynchronous:** queued until funds suffice, cancelled after 14 working days, can be rejected by the bank. **Refund status is only in the portal**; failures arrive by e-mail to the merchant. Fee 5 CZK per refund. Possible for at least 6 months. Refunds go back by the original method.
- **Notifications:** JSON under REST v2.0 (form-encoded under the old API), fields including `transId`, `merchant`, `test`, `price`, `curr`, `refId`, `secret`, `status`; only `PAID`, `CANCELLED`, `AUTHORIZED` are pushed. Any 2xx acknowledges; otherwise up to 1000 retries, then an e-mail. Duplicates happen. The status call is the only trusted result. Redirects are not trusted, and a redirect to the paid URL is only made within an hour of creation.
- **Notification IPs** are published at `payments.comgate.cz/ips-v4`, read today as `89.185.236.55/32` and `93.185.101.155/32`, and the documentation suggests refreshing about daily.
- **Our calls need our server's IPv4 on the merchant's whitelist in the portal.** IPv6 is not supported. Each centre must enter this, so hosting needs a fixed egress IP.
- Wallets: `APPLEPAY_REDIRECT`, `GOOGLEPAY_REDIRECT` as `method`, needing `CARD_CZ_COMGATE` or `CARD_CZ_CSOB_2` on the merchant; the shop should check availability first (`window.ApplePaySession`, Google's `isReadyToPay`); the gateway falls back to a card.
- The in-page Checkout SDK needs domain approval per domain, a `.well-known` file and CSP changes.
- Minimum amount 1 CZK, 0.10 EUR.

**Not verifiable publicly: decided, and isolated in the adapter**

| Unknown | Decision |
|---|---|
| How test mode behaves end to end (test pushes, IPs, test cards): the `test` flag is documented, its practice needs a merchant account | Send `test` as documented; our fake gateway is the test environment; check on first contact with a real account (open question) |
| Unit of `price`: `refund.amount` is stated in hundredths, `price` only "integer" | Minor units for both, one constant in `comgate.mapper.ts`; a live check is the first line of that open question |
| Maximum length of `refId` | Send `Payment.id` (36 characters) as the simplest thing; if refused, the adapter shortens it and matching uses `transId` only, which is already the key |
| `method` values beyond `ALL` and the redirect pair; which bank buttons appear | Use only those three; the merchant's portal decides the rest |
| Whether every REST-created payment pushes JSON | Accept JSON and form-encoded on the route |
| The status path: the notification page names `/2.0/status`, the REST reference `GET payment/transId/{id}.json` | Use the REST reference; one constant in the adapter |
| What a bank transfer arriving after expiry does (a final `CANCELLED` should end it) | Status from the API wins, also over a local `cancelled` (§5.3); late money goes back |
| Whether code 0 on a create can precede a failing redirect | Handled as an abandoned payment: it expires |
| Which of 1100, 1200, 1500 mean "not executed" | All `needs_check` for refunds, `GATEWAY_UNAVAILABLE` for creates |
| Wallet tile behaviour on the hosted page | Follow the doc's checks; the documented fallback to a card is acceptable |

### 2.9 The gateway port and the fake
**Port** (`src/payments/gateway/payment-gateway.port.ts`), provider-neutral (PAY-1):
```ts
export const PAYMENT_GATEWAYS = Symbol('PAYMENT_GATEWAYS') // Record<PaymentProvider, PaymentGateway>
export interface GatewayCredentials { merchantId: string; secret: string; testMode: boolean }
export type PaymentChannel = 'all' | 'apple_pay' | 'google_pay'
export interface GatewayPaymentState {
  status: 'pending' | 'paid' | 'cancelled'; amountMinor: number; currency: Currency
  reference: string; testMode: boolean
}
export interface GatewayNotification { merchantId: string; transactionId: string; status: string; secret: string; testMode: boolean }
export interface PaymentGateway {
  readonly provider: PaymentProvider
  create(c: GatewayCredentials, r: {
    amountMinor: number; currency: Currency; reference: string; label: string; payerName: string
    payerEmail: string | null; payerPhone: string | null; language: Language; country: string
    channel: PaymentChannel; expiresInMinutes: number; returnUrl: string
  }): Promise<{ transactionId: string; redirectUrl: string }>
  status(c: GatewayCredentials, transactionId: string): Promise<GatewayPaymentState>
  cancel(c: GatewayCredentials, transactionId: string): Promise<'cancelled' | 'not_cancellable'>
  /** Never retried by the adapter. `unknown` = the request may have been executed. */
  refund(c: GatewayCredentials, r: { transactionId: string; amountMinor: number; reference: string }):
    Promise<'accepted' | 'refused' | 'unknown' | 'not_sent'>
  verify(c: GatewayCredentials): Promise<{ ok: boolean; methods: readonly string[] }>
  acceptsSource(ip: string): boolean
  /** Reads only what it needs; null when the body is not a notification. Never throws on extra fields. */
  parseNotification(body: unknown): GatewayNotification | null
}
```
Everything Comgate-specific (`method` mapping, codes, `label`, field names, the unknowns above) is in `src/apis/comgate/comgate.gateway.ts` over `HttpService`, timeouts 10 s (20 s for a refund), and depcruise keeps it behind the port (§8). `label` is `Rez. <first 8 of id>` or `Dluh <…>`, never above 16.

**Comgate test mode** is `account.testMode → test: true` on creates and refunds. `testMode` is pinned on the `Payment`, so a mode switch cannot affect a payment in flight.

**The fake gateway** (`api/test/mocks/fake-comgate/`) implements the documented REST subset:
- `state.ts`: pure state machine (payments, refunds, Basic auth check, 1401, 1402, partial limit, status transitions).
- `comgate.mock.ts`: MSW handlers over it, for the Jest suites.
- `server.ts`, `npm run fake:comgate` (port 8091): a real HTTP server for real-runtime evidence and Playwright, with a plain payment page ("Zaplatit", "Zrušit"), which sends the JSON notification to the configured `http://127.0.0.1:8080/api/payments/comgate/notify` with the centre's `Host`.
- `POST /__control/…`: deliver twice, delay, drop a push, next refund → `unknown` / 1402, next create → 500.

It is never deployed: `COMGATE_API_URL` must be the official URL when `NODE_ENV=production` (Joi). Fixtures come from the fields documented above; a real capture replaces them when an account exists.

### 2.10 ADM-4 (admin §2.5, refined)
- **`CentreCompany`:** as admin §2.5, plus `country` (`CZ`, `SK`), which drives retention (§2.13). Per-field autosave.
- **Completeness gate:** a receipt cannot be printed without company details. `legalName`, `ico`, `addressLines` and all three series are required before a payment: `POST /reception/payments` and `PUT /payment-gateway` answer 409 `COMPANY_INCOMPLETE`, and `gateway` is not offered at checkout. The booking flows stay as they are.
- **`NumberSeries`:** three kinds (`receipt`, `invoice`, `credit_note`; the mock draws two, D5). Pattern: one `{N…}`, at most one `{YYYY}`, ≤ 32 safe characters (400 `NUMBER_SERIES_INVALID`). A new centre gets default rows (`D{YYYY}-{NNNNN}`, `F{YYYY}-{NNNN}`, `O{YYYY}-{NNNN}`) from `PlatformCentresService.create`.
- **Number taken:** `UPDATE … RETURNING` in the document's transaction (ERD), so a rollback leaves no gap. With `{YYYY}` in the pattern, the first document of a new centre-local year sets `year` and restarts `nextNumber` at 1; the trigger's "only goes up" allows a decrease only with a higher `year`. A lower `nextNumber` from the API is 409 `NUMBER_GOES_DOWN`.
- **`PaymentGatewayAccount`:** AES-256-GCM through `GatewaySecretCipher` (AAD `centreId|provider|merchantId|keyRef`), keys from the secret store as `PAYMENT_SECRET_KEYS` (`keyRef:base64` list) and `PAYMENT_SECRET_KEY_ID` (the snapshot key's pattern, dev values invalid in production). Only `GatewayCredentialsService` decrypts. `PUT` calls `verify` outside the transaction first (a refusal 400 `GATEWAY_CREDENTIALS_REJECTED`), then archives the old row; **in-flight payments and refunds keep using the row they were created with.**
- **Two controls beyond admin §2.5:** `PATCH /payment-gateway/mode` (autosave) and `DELETE /payment-gateway` (archives: not offered from then on, in-flight work continues).
- **The screen tells the admin what to enter in the Comgate portal:** the notification URL and our server IPs (`PAYMENT_EGRESS_IPS`, read-only). Without them nothing works, and nothing in the system could otherwise explain why. The credentials dialog is the one non-autosave control: merchant id and secret are one pair, verified together.
- **Live gate (XC-23).** `PAYMENTS_LIVE_ALLOWED` (default false): setting `testMode = false` answers 409 `LIVE_PAYMENTS_DISABLED`. Turning it on is the deployment step that follows the security review, so real money cannot start by accident.
- **`AddOn.vatRateBp`** (nullable; null = the list's rate, ADR-0046) lands here, as the open question assigned, from the curated list; the engine uses it. This is a seam for the accountant's answer, not a position on the rate.

### 2.11 Desk recording (PAY-2, `src/payments/desk/`)
**The dialog's data:** `GET /reception/payments/due` by `customerId`, `bookingId` or **`orderId`**. Everything outstanding, preselected: charges of today's and earlier bookings, fees.

`POST /reception/payments`, request transaction:
- Orders locked in id order; each item's outstanding re-read; above it 409 `NOTHING_DUE`; `Σ items = Σ tenders` else 400 `PAYMENT_AMOUNT_MISMATCH`; all items of one payer (a survivor and its merged duplicates count as one), else 400 `VALIDATION_FAILED`.
- **`clientRequestId`** (uuid, unique per centre): a double tap returns the first answer.
- One `Payment` per tender, `recordedByStaffId`, parts, posting, receipt, `syncPaid`, audit. Every payment appears in ADM-5 under `money`.
- **Cash rounding (ADR-0046 left it here).** `cashRoundingUnit(currency)` in `src/sales/ledger/cash-rounding.ts`: CZK 100 (no coins below a crown), EUR 1 (none, until §17 answers). Half up. `Payment.amountMinor` = what the drawer holds, `roundingMinor` the signed difference, posted to `cash_rounding`. The order settles to the haléř. `POST /reception/payments/preview` answers the rounded figure and the change, so the client computes nothing that counts (XC-8); `tenderedMinor` is optional and printed.
- **No online rule applies:** debt, block and limit are not checked (ADR-0064).

**Anonymised and merged profiles (GDPR §2.7 point 5, ADR-0060).** The route takes due parts, not a person, and **never applies `LIVE_PROFILE`**: `CUSTOMER_ANONYMISED` and `CUSTOMER_MERGED` belong to writes about a person, and taking money for an order is not one. The receipt prints no name either way, and the outbox row ends `skipped / no_address`.

**Finding such a debt:** search cannot find a name that is gone, so **`GET /reception/payments/open-items`** lists every past-due item, oldest first, with "Anonymizovaný profil" where it applies. It is a second view on "Platby dne" ("Nezaplaceno", G-P5), opening the same dialog by `orderId`. A calendar booking of such a person opens it too.

**Write-off:** `POST /due-parts/:duePartId/write-off` (centre admin, reason code `bad_debt` | `goodwill` | `other`): `fee_waiver` posting, a `fee_waived` event when the part has a booking, audit. GDPR §2.3.1 already sends the admin to "waive the fee", which until now existed only at the moment of a cancellation.

**MultiSport is not in this dialog (D2).** Cards are confirmed only at check-in (benefit §7.2).

**Check-in, calendar:** `bookingActions.ts` gains "Přijmout platbu" (calendar §7.3); `NewBookingDialog.onCreated` opens it for `at_desk`; the `unpaid` row in `reasonRows.ts` gains "Přijmout" (check-in §7.4, benefit D6).

### 2.12 Paying later, online
- `POST /me/orders/:orderId/payments`: the order's outstanding on a confirmed booking of the caller (BKG-5).
- `POST /me/debts/payments`: every past-due row of the caller, no selection (BKG-13: "online or at the desk"). Eligibility's debt notice gains the action.
- Both: same steps and `applyPaid`, no `heldOrderId`, no hold. Body `{ channel }`; **amounts come from the server** (XC-8). `onlineBlocked` refuses (ADR-0064): a blocked customer is served at the desk (CUS-7). At most one live payment per profile for these two routes.

**BEN-2 (benefit §7.2):**
- `remainderMethods` gains `gateway` in `options`, the one rule, so the prepay-with-remainder case opens as promised, and `withCards` and `mustPrepay` stay as written. `mustPrepay` then means "this centre takes no online payment", which is still true at `sever`.
- `settledByOthersMinor`: `benefit-reason.source.ts` (hard-coded 0) reads `settled − coveredMinor`, so a paid remainder caps the coverage.
- **Surplus decided:** an extra card beyond what is unpaid covers nothing; the cap means no surplus exists and nothing is refunded. `minutesToAdd` already refuses a new card on a booking with money on it.

### 2.13 Billing documents (PAY-4, TEN-5, `src/sales/billing/`, rendering in `src/payments/documents/`)
**Issued in the transaction of the cause:** number taken, `BillingDocument` row with its full **`snapshot`** (company as of now, lines, VAT, tender, rounding, tendered, language, look values, `templateVersion`). A later change of company details never alters an issued document.

| Kind | When | Number | Buyer |
|---|---|---|---|
| `receipt` | Every paid `Payment` (partial unique on `payment_id`) | `receipt` series | **None. A receipt prints no customer name** (GDPR §2.7 point 3) |
| `invoice` | On request, one per payment (`me` or `reception`; 409 `INVOICE_EXISTS`) | `invoice` series | Company name, IČO, DIČ, address, typed; digits and shape checked only, no register lookup |
| `credit_note` | Every `accepted` refund, referencing the original document | `credit_note` series | Copies the invoice's buyer if the payment has one |

Lines of a partial or multi-order payment: pro rata over the settled parts' lines (`documentLines`, pure, largest remainder). VAT per rate from the gross, ADR-0046's one rule, shared with `vatBreakdown`. Non-VAT payer: no VAT rows, empty `vatBreakdown`. Every position on content is unverified law (§17): the layout has a `templateVersion` and is one file, so a correction is a new version, never a rewrite of an issued one.

**Test-mode documents** take no series number: `TEST-<first 8 of id>`, `numberSeriesId` null, a watermark on the PDF, so a test can never burn or disorder a live series.

**The contradiction with the ERD (GDPR §2.7 point 3) is resolved thus:**
- `BillingDocument` is **immutable by trigger**, except: `documentId` and `renderedAt` set once; and after `retainUntil`, `buyer` and `documentId` may go to null.
- **An issued invoice keeps the buyer's name through anonymisation**, with `subjectProfileId` kept, until `retainUntil`. The ERD line changes accordingly (Choice 93).
- **`retainUntil`:** `retentionUntil(country, issuedAt)` from a table in `src/sales/billing/retention.ts`: end of the 10th calendar year for CZ, as the safe default GDPR §2.7 point 2 recommends; **SK the same until §17 answers**. Set on the row and on its `Document`.
- **The sweep (GDPR §7.3):** `Document` past `retainUntil`, personal, subject anonymised: the sweep clears `billing_document.buyer` and `.document_id` first, then row and bytes. Number, amounts and VAT stay: they identify nobody and the number stays unique. Receipts' PDFs are `internal`: no personal data, not swept.

**PDF.** `pdfkit` (new dependency, pure JS, no browser), fonts from the curated pair embedded for Czech diacritics; a pure `renderBillingPdf(snapshot, logo)`. Rendering is outside the transaction: `BillingDocumentsRenderTask` (§5.5) renders, stores through `DocumentStore` (`receipt_pdf`, `invoice_pdf`, `credit_note_pdf`; deterministic key, so a retry overwrites its own), links the `Document`, **and only then writes the outbox row**. A mail therefore always has its PDF, and a render failure retries without losing the money facts.

**E-mail (NOT-2):** `PaymentMailSource` for `payment_receipt` and `refund_issued` (notifications §7.1, injects nothing). `MailContent` gains `documents: { documentId, filename }[]`; the send task reads the bytes outside the transaction (`notifications-core-generic` is kept: documents by id only). Copy per §10.3. A row holds ids and amounts only.

**Downloads:** `GET /me/billing-documents/:id/pdf` (own, `subjectProfileId` or through the payment's profile; else 404), `GET /reception/billing-documents/:id/pdf` (writes `document_download` per XC-16 when the document has a buyer). A not-yet-rendered document answers 409 `DOCUMENT_NOT_READY`.

### 2.14 Daily summary (PAY-5)
`GET /reception/payments/daily?date=&staffMemberId=`: one centre-local day through `local-time.ts`, `paidAt` and refund acceptance as UTC instants, reception and up.
- **Rows:** time, customer (current name or the anonymised label), item, method, staff (null for online), amount, document number; refunds negative. Paged envelope.
- **`byMethod`:** cash, terminal, online: count and sum, net of refunds; `byStaff`: count and sum. A later card adds "Z kreditu" (not money) and MultiSport reads the check-in fact (D3).
- **`drawer`:** `cashInMinor`, `cashOutMinor`, `cashNetMinor`. **No opening balance and no "expected state":** the system does not know the opening float; full closing is P5. "Copy promises only what the system does" (D3).
- `POST …/daily/export`: CSV (`common/csv/csv-cell.ts`): time, item, method, staff, amount, number. **No customer names**, so it is not a customer-data export (admin's call 3).
- Test-mode rows carry `testMode` and are shown as such, and left out of the sums.

## 3. Schema delta and ERD delta

### 3.1 Prisma (`api/prisma/schema.prisma`)
All models: `centreId`, composite tenant FKs (Restrict), `@@unique([centreId, id])`, the audit block, snake_case `@@map` as below. Enums per §3.3.

```prisma
model CentreCompany { centreId @unique; legalName String; ico String?; dic String?; addressLines String[]; country Country; vatPayer Boolean @default(false) @@map("centre_company") }
model NumberSeries { kind BillingDocumentKind; pattern String; year Int; startNumber Int; nextNumber Int; @@unique([centreId, kind]) @@map("billing_number_series") }
model PaymentGatewayAccount { provider PaymentProvider; merchantId String; secretCiphertext Bytes; keyRef String; testMode Boolean @default(true); archivedAt DateTime? @@map("payment_gateway_account") }
model LedgerAccount { kind LedgerAccountKind; customerProfileId String?; orderId String?; benefitProviderId String?; currency Currency; version Int @default(0) @@map("ledger_account") }
model LedgerTransaction { kind LedgerTransactionKind; actorKind ActorKind; actorStaffId String?; currency Currency; occurredAt DateTime @db.Timestamptz(3) @@map("ledger_transaction") }
model LedgerEntry { id BigInt @id @default(autoincrement()); transactionId String; accountId String; orderDuePartId String?; bookingId String?; amountMinor BigInt; @@index([centreId, accountId]) @@index([centreId, bookingId]) @@index([centreId, orderDuePartId]) @@map("ledger_entry") }
model Payment { customerProfileId String; gatewayAccountId String?; ledgerTransactionId String? @unique; recordedByStaffId String?; heldOrderId String?; tender Tender; provider PaymentProvider?; providerTransactionId String?; channel String?; status PaymentStatus; amountMinor Int; roundingMinor Int @default(0); tenderedMinor Int?; currency Currency; testMode Boolean @default(false); redirectUrl String?; checkoutSnapshot Json?; clientRequestId String?; paidAt DateTime? @db.Timestamptz(3); @@unique([centreId, provider, providerTransactionId]) @@index([centreId, paidAt]) @@index([centreId, status, createdAt]) @@index([centreId, customerProfileId]) @@map("payment") }
model PaymentPart { paymentId String; orderId String; orderDuePartId String; bookingId String?; amountMinor Int; @@index([centreId, paymentId]) @@index([centreId, orderId]) @@map("payment_part") }
model PaymentGatewayEvent { id BigInt @id @default(autoincrement()); paymentId String?; provider PaymentProvider; providerEventKey String; sourceIp String; outcome GatewayEventOutcome?; processedAt DateTime? @db.Timestamptz(3); @@unique([centreId, provider, providerEventKey]) @@map("payment_gateway_event") }
model Refund { orderId String; paymentId String?; bookingId String?; ledgerTransactionId String @unique; reversalTransactionId String? @unique; staffId String?; actorKind ActorKind; target RefundTarget; tender Tender?; status RefundStatus; reason RefundReason; note String?; amountMinor Int; roundingMinor Int @default(0); sendAttempts Int @default(0); sendingAt DateTime? @db.Timestamptz(3); acceptedAt DateTime? @db.Timestamptz(3); clientRequestId String?; providerRefundId String?; @@index([centreId, status]) @@index([centreId, paymentId]) @@map("payment_refund") }
model BillingDocument { numberSeriesId String?; paymentId String?; refundId String?; orderId String?; subjectProfileId String?; originalDocumentId String?; documentId String?; number String; kind BillingDocumentKind; totalMinor Int; currency Currency; vatBreakdown Json; snapshot Json?; buyer Json?; language Language; testMode Boolean @default(false); retainUntil DateTime? @db.Date; issuedAt DateTime @db.Timestamptz(3); renderedAt DateTime? @db.Timestamptz(3); @@unique([centreId, number]) @@index([centreId, subjectProfileId]) @@map("billing_document") }
// Existing models:
// Activity: paymentMethods PaymentMethod[] @default([gateway])   AddOn: vatRateBp Int?
// Order, OrderDuePart, Booking, CustomerProfile, StaffMember, Document, BenefitProvider: the opposite relations.
```
`LedgerTransaction.actorStaffId` replaces the ERD's `actorAccountId`: a customer's transaction records `actorKind customer` and no account, so nothing needs detaching at erasure (the `app_detach_customer_booking_events` problem does not recur), and staff rows stay anchored (Choice 83). `refundMinor` etc. stay on `BookingEvent.details` as today.

### 3.2 Migrations (generated; hand-SQL per ADR-0010)
`*_ledger`, `*_payments`, `*_billing`, `*_company_gateway`, generated with `npm run migrations-generate`, plus one hand-SQL block each:
- **RLS:** `ENABLE`, `FORCE`, `tenant_isolation` policy on all 11 tables; `tenancy-invariants` asserts it.
- **Grants:** `bts_app` no UPDATE or DELETE on `ledger_transaction`, `ledger_entry`, `payment_part`; no DELETE on `payment`, `payment_refund`, `billing_document`, `payment_gateway_event`, `ledger_account`. `billing_document` UPDATE by column (`document_id`, `rendered_at`, `buyer`). `bts_platform` keeps all of them so a restore works (§2.1).
- **Triggers:** `ledger_transaction_balanced` (deferred constraint); `ledger_credit_not_negative` (deferred); `billing_document_immutable`; `number_series_only_up` (a decrease only with a higher `year`).
- **Partial uniques:** one active gateway account per `(centre, provider)` where `archived_at IS NULL`; one system account per `(centre, kind)`; one account per owner; one live payment per `held_order_id` where status in `created`, `pending`; one receipt and one invoice per `payment_id`; one credit note per `refund_id`; `clientRequestId` per centre, on `payment` and `payment_refund`.
- **CHECKs:** account owner per kind; `ledger_entry.amount_minor <> 0`; `amount_minor > 0` on money rows; `tender = 'gateway'` ⇔ `provider` and `gateway_account_id` set; `reason <> 'other' OR note IS NOT NULL` is **not** a CHECK (erasure clears the note), but a service rule; `pattern` shape in the service.
- **Enum additions** to `ledger_*` come with the tables; `booking_event_kind` unchanged.
- **Risk:** additive only. `Activity.payment_methods` backfills to `{gateway}`, which offers nothing until a gateway account exists. Dev and test databases are reseeded (§9): an order from before this card has no ledger account and reads settled 0, so existing dev rows simply look unpaid. No live centre exists (spec §9).

### 3.3 ERD delta (`api-dev` lands it with the schema; T1, T3, T5, T7 per table)
Diagram 4, replacing the relations and entities named:
```mermaid
erDiagram
  Order ||--o| LedgerAccount : "is tracked in"
  CustomerProfile ||--o| LedgerAccount : "holds credit in"
  LedgerTransaction ||--|{ LedgerEntry : balances
  LedgerAccount ||--o{ LedgerEntry : "is posted by"
  OrderDuePart |o--o{ LedgerEntry : "is allocated"
  Booking |o--o{ LedgerEntry : "is allocated"
  Payment ||--|{ PaymentPart : "goes to"
  OrderDuePart ||--o{ PaymentPart : "is paid by"
  Order |o--o{ Payment : "is held for"
  PaymentGatewayAccount |o--o{ Payment : processes
  Payment |o--o| LedgerTransaction : posts
  Payment |o--o{ PaymentGatewayEvent : "is notified by"
  Order ||--o{ Refund : "is refunded by"
  Payment |o--o{ Refund : "returns via"
  Refund ||--|| LedgerTransaction : posts
  NumberSeries |o--o{ BillingDocument : numbers
  Payment |o--o{ BillingDocument : "is receipted by"
  Refund |o--o| BillingDocument : "is credited by"
  BillingDocument |o--o{ BillingDocument : corrects
  CustomerProfile |o--o{ BillingDocument : "is the subject of"
  Document |o--o| BillingDocument : renders

  LedgerTransaction { uuid id PK
    uuid centreId FK
    uuid actorStaffId FK "nullable"
    LedgerTransactionKind kind
    ActorKind actorKind
    Currency currency
    timestamptz occurredAt }
  LedgerEntry { bigint id PK
    uuid centreId FK
    uuid transactionId FK
    uuid accountId FK
    uuid orderDuePartId FK "nullable"
    uuid bookingId FK "nullable, set at posting (Choice 88)"
    bigint amountMinor "signed, debit positive" }
  Payment { uuid id PK
    uuid centreId FK
    uuid customerProfileId FK
    uuid heldOrderId FK "nullable"
    uuid gatewayAccountId FK "nullable"
    uuid ledgerTransactionId FK "UK, null until paid"
    uuid recordedByStaffId FK "nullable"
    Tender tender
    PaymentProvider provider "nullable"
    string providerTransactionId "UK with centre and provider"
    PaymentStatus status
    int amountMinor "what the tender took"
    int roundingMinor "cash, signed"
    bool testMode "pinned at creation"
    timestamptz paidAt }
  PaymentPart { uuid id PK
    uuid centreId FK
    uuid paymentId FK
    uuid orderId FK
    uuid orderDuePartId FK
    uuid bookingId FK "nullable"
    int amountMinor }
  PaymentGatewayEvent { bigint id PK
    uuid centreId FK
    uuid paymentId FK "nullable"
    PaymentProvider provider
    string providerEventKey "UK with centre and provider"
    string sourceIp
    GatewayEventOutcome outcome
    timestamptz processedAt }
  Refund { uuid id PK
    uuid centreId FK
    uuid orderId FK
    uuid paymentId FK "nullable = to credit"
    uuid bookingId FK "nullable"
    uuid ledgerTransactionId FK "UK"
    uuid reversalTransactionId FK "nullable, UK"
    uuid staffId FK "nullable = customer or system"
    RefundTarget target
    Tender tender "nullable = credit"
    RefundStatus status
    RefundReason reason
    string note "nullable, cleared at erasure"
    int amountMinor
    string providerRefundId "nullable; Comgate returns none" }
  BillingDocument { uuid id PK
    uuid centreId FK
    uuid numberSeriesId FK "nullable = imported or test"
    uuid paymentId FK "nullable"
    uuid refundId FK "nullable"
    uuid orderId FK "nullable"
    uuid subjectProfileId FK "nullable, kept after anonymisation"
    uuid originalDocumentId FK "nullable"
    uuid documentId FK "nullable until rendered"
    string number "UK with centreId"
    BillingDocumentKind kind
    int totalMinor
    jsonb vatBreakdown
    jsonb snapshot
    jsonb buyer "nullable; invoices only"
    date retainUntil
    timestamptz issuedAt }
```
Other diagrams: `CentreCompany` gains `string[] addressLines`, `Country country`; `Activity.paymentMethods` loses "pending"; `AddOn.vatRateBp` nullable, no longer pending; `CancellationPolicy.refundTarget` loses its note. `LedgerEntry.orderDuePartId` is uuid (Choice 45 stands; the diagram's `int` was stale). `LedgerTransaction.actorAccountId` is replaced.

**Entities rows (replace or add):**
- `Payment` | `payment` | "One sum of outside money by one tender: gateway, cash or terminal (with the staff member). Goes to due parts through `PaymentPart`. Unique per (centre, provider, transaction). Pinned to its gateway account and test mode. The daily summary is a query over it." | PAY-1, PAY-2, PAY-5, PAY-6, XC-13
- `PaymentPart` | `payment_part` | "Where a payment goes: a due part and, for a charge, a booking. The ledger entries are written from these rows." | PAY-2, BKG-13, XC-25
- `Refund` | `payment_refund` | "Money back from one payment, or to credit: reason code, who, status. `accepted` means the gateway accepted the request. A failed refund posts a reversal." | PAY-3, XC-11, BKG-6, RES-7
- `BillingDocument` | `billing_document` | "A receipt, invoice or credit note with its centre-unique number and a full snapshot. Immutable. A receipt holds no customer name. An issued invoice keeps its buyer through GDPR anonymisation until `retainUntil`, when buyer and PDF are removed and number and amounts stay." | PAY-4, GDPR-1, TEN-5, PLT-4
- `LedgerEntry`: add "carrying the due part and booking it was allocated to at posting".
- `LedgerAccount`: replace "An optimistic `version` serialises postings" with "Owner accounts bump an optimistic `version`; system accounts have one row per centre and are never locked."
- `PaymentGatewayEvent`: "unique per (centre, provider, event key)"; "holds no payload".

**Enums:**
- `LedgerAccountKind` + `cash_rounding`; `LedgerTransactionKind` + `order_adjustment`.
- `RefundStatus`: `pending`, `sending`, `accepted`, `needs_check`, `failed` (was `pending`, `succeeded`, `failed`).
- New: `RefundReason`: `closure`, `customer_request`, `service_problem`, `price_change`, `recording_error`, `other`, `customer_cancelled`, `payment_too_late`, `surplus`. `GatewayEventOutcome`: `processed`, `duplicate`, `ignored_unknown`, `mismatch`. `Country`: `CZ`, `SK`.
- `OrderStatus`: note that `settled` stays unused (§2.2).

**Notes for implementation:** the ledger line is replaced by §2.1's; "Other hand-SQL" gains §3.2's list.

**Choices (renumber at landing; ERD last is 87):**
88. **Order-account entries carry `bookingId`, allocated once at posting.** Alternative: re-walk §18.5 at each read. Why: a move or a sibling cancel must not re-attribute history.
89. **System accounts carry no version check.** Alternative: ADR-0005 for all. Why: one centre's parallel payments would conflict on `revenue`.
90. **`Payment` plus `PaymentPart`, not `Payment → one due part`.** Alternative: one payment row per part. Why: one Comgate transaction or one cash sum spans orders, and `(provider, transaction)` must stay unique.
91. **`OrderDuePart.amountMinor` is the plan; the ledger is what is owed.** Alternative: rewrite parts on a cancel. Why: Choice 61's re-plan stays simple and §18.5's write-down has one home.
92. **`RefundStatus.accepted` and `needs_check`.** Alternative: the approved `succeeded`. Why: Comgate reports only that it accepted a request and has no refund status API; the name must not claim more, and an unknown outcome needs a person.
93. **An issued invoice keeps its buyer until `retainUntil`; a receipt holds none.** Replaces "the name is anonymised". GDPR §2.7 point 3.
94. **`LedgerTransaction.actorStaffId`, never a customer's account.** Why: no erasure step on an append-only table.
95. **`OrderStatus.settled` is not written.** Why: no stored "paid" beside a ledger.
96. **Refund reason is a code; free text only on the mutable row.** Why: nothing personal in append-only rows (ADR-0063).

## 4. API contract

**Access:** explicit on every route; `Cache-Control: no-store`; no `{ support: true }` (support sees no money routes in v1). Suspended centre → 503, **except the notification route**. Tags `PAYMENTS_TAG`, `BILLING_TAG`, `CENTRE_COMPANY_TAG`.

| Verb + route | Access | Body / query | Response |
|---|---|---|---|
| `POST /payments/comgate/notify` | `@Public()`, `@AvailableWhenSuspended()`, manual tx, pinned in the route inventory | raw (§5.2) | §5.2 |
| `POST /bookings/orders/:orderId/pay` | signedIn, manual tx | `PayOrderDto` | 201 `PaymentStartDto` |
| `GET /me/payments` | signedIn | `PaginatedQuery` | 200 `Paginator<MyPaymentDto>` |
| `GET /me/payments/:paymentId` | signedIn | — | 200 `MyPaymentDto` |
| `POST /me/payments/:paymentId/refresh` | signedIn, manual tx | — | 200 `MyPaymentDto` |
| `POST /me/payments/:paymentId/cancel` | signedIn, manual tx | — | 200 `MyPaymentDto` |
| `POST /me/orders/:orderId/payments` | signedIn, manual tx | `{ channel }` | 201 `PaymentStartDto` |
| `POST /me/debts/payments` | signedIn, manual tx | `{ channel }` | 201 `PaymentStartDto` |
| `POST /me/payments/:paymentId/invoice` | signedIn | `InvoiceRequestDto` | 201 `BillingDocumentDto` |
| `GET /me/billing-documents/:id/pdf` | signedIn, manual tx | — | 200 `application/pdf` |
| `GET /reception/payments/due` | reception | exactly one of `customerId`, `bookingId`, `orderId` | 200 `DeskDueDto` |
| `POST /reception/payments/preview` | reception | `RecordPaymentsDto` less `clientRequestId` | 200 `DeskPaymentPreviewDto` |
| `POST /reception/payments` | reception | `RecordPaymentsDto` | 201 `RecordedPaymentsDto` |
| `GET /reception/payments/open-items` | reception | `PaginatedQuery` | 200 `Paginator<OpenItemDto>` |
| `GET /reception/payments/daily` | reception | `date`, `staffMemberId?`, page | 200 `DailyPaymentsDto` |
| `POST /reception/payments/daily/export` | reception | `date`, `staffMemberId?` | 200 `text/csv` |
| `GET /reception/payments/:paymentId` | reception | — | 200 `DeskPaymentDto` (refundable, refunds, documents) |
| `POST /reception/payments/:paymentId/invoice` | reception | `InvoiceRequestDto` | 201 `BillingDocumentDto` |
| `GET /reception/billing-documents/:id/pdf` | reception, manual tx | — | 200 `application/pdf` |
| `POST /payments/:paymentId/refunds` | reception + `assertMayRefund` | `CreateRefundDto` | 201 `RefundDto[]` |
| `GET /refunds` | reception + `assertMayRefund` | `status?`, page | 200 `Paginator<RefundDto>` |
| `POST /refunds/:refundId/resolve` | reception + `assertMayRefund` | `{ outcome }` | 200 `RefundDto` |
| `POST /due-parts/:duePartId/write-off` | centre_admin | `{ reason }` | 204 |
| `GET`, `PATCH /company` | centre_admin | autosave one field | 200 `CompanyDto` |
| `GET /number-series`; `PATCH /number-series/:kind` | centre_admin | `{ pattern?, nextNumber? }` | 200 |
| `GET`, `PUT`, `DELETE /payment-gateway`; `PATCH …/mode`; `POST …/test` | centre_admin (`PUT`, `test` manual tx) | §2.10 | 200 `PaymentGatewayDto` / 204 |

**Changed routes:**
- `POST /bookings/orders/:id/confirm`: refuses `remainder: gateway` (409 `PAYMENT_METHOD_UNAVAILABLE`; use `/pay`) and a live payment.
- `RemainderMethodEnum` gains `GATEWAY`. `checkout.remainderMethods` includes it when: an active account exists, the activity's `paymentMethods` has `gateway`, the company gate holds, the amount is at least the currency's minimum, and the caller has an e-mail or phone.
- `HeldOrderDto.pendingPayment: { paymentId, redirectUrl } | null`.
- `StaffCancelDto`, `NoShowBookingDto`, `MoveBookingDto` gain `refund?: { target: RefundTargetEnum; reason: RefundReasonEnum; note?: string }`, required when the preview's `refundMinor > 0` (400 `REFUND_REASON_REQUIRED`). `NoShowPreviewDto`, `StaffCancelPreviewDto`, `MovePreviewDto` gain `refundSplit: { gatewayMinor, cashMinor, terminalMinor }`.
- `PATCH /booking/rules`: `original_method` no longer refused where an active gateway account exists; elsewhere the existing `REFUND_TARGET_UNAVAILABLE`.
- `ActivityDto.paymentMethods` read and written, `gateway` only for now.
- `AddOnDto.vatRateBp`.
- `ErasureBlockerEnum` gains `CREDIT`, `PENDING_PAYMENT`; the admin's erasure body gains `acceptCredit?: boolean`, beside `acceptDebt`.

**DTOs** (whitelisted):
- **`PayOrderDto`** = `ConfirmOrderDto` less `remainder`, plus `channel: 'all' | 'apple_pay' | 'google_pay'`.
- **`PaymentStartDto`** `{ paymentId, redirectUrl, holdExpiresAt: Date | null }`.
- **`MyPaymentDto`** `{ id, status, outcome: 'pending' | 'paid' | 'cancelled' | 'failed' | 'returned', amountMinor, currency, createdAt, paidAt, orderIds: string[], bookingIds: string[], heldOrderId: string | null, holdExpiresAt: Date | null, documents: BillingDocumentDto[], refunds: { amountMinor, target, status }[] }`. `returned` = late money went back.
- **`RecordPaymentsDto`** `{ clientRequestId: uuid, items: { duePartId: uuid, bookingId: uuid | null, amountMinor: int > 0 }[] (1–50), tenders: { tender: 'cash' | 'card_terminal', amountMinor: int > 0, tenderedMinor?: int }[] (1–2) }`.
- **`DeskDueDto`** `{ customer: { id, name, anonymised: boolean }, items: { duePartId, bookingId, orderId, kind: 'charge' | 'fee', label facts (activity, resource, startsAt), outstandingMinor }[], currency }`.
- **`DeskPaymentPreviewDto`** `{ tenders: { tender, dueMinor, amountMinor, roundingMinor, changeMinor | null }[], totalMinor }`.
- **`OpenItemDto`** `DeskDueDto` item + `customer` + `dueAt`.
- **`DailyPaymentsDto`** `{ date, rows: Paginator<DailyRowDto>, byMethod: { method: 'cash' | 'card_terminal' | 'online', count, sumMinor }[], byStaff: { staffMemberId, name, count, sumMinor }[], drawer: { cashInMinor, cashOutMinor, cashNetMinor } }`.
- **`CreateRefundDto`** `{ clientRequestId: uuid, amountMinor: int > 0, target, reason (staff codes only), note? }`. Above refundable 409 `REFUND_TOO_LARGE [refundableMinor]`.
- **`RefundDto`** `{ id, paymentId, amountMinor, target, tender, status, reason, hasNote, at, staffName: string | null }`; the note is returned only on `DeskPaymentDto`, to refund-permitted staff.
- **`InvoiceRequestDto`** `{ companyName (1–200), ico: /^\d{8}$/, dic?: /^[A-Z]{2}\d{8,12}$/, addressLines: string[] (1–4) }`.
- **`BillingDocumentDto`** `{ id, number, kind, issuedAt, totalMinor, currency, testMode, ready: boolean }`.
- **`PaymentGatewayDto`** `{ provider, merchantIdMasked, testMode, secretChangedAt, notifyUrl, serverIps: string[], liveAllowed: boolean } | null`. **Never the secret or its ciphertext.**
- **`CompanyDto`** `{ legalName, ico, dic, addressLines, country, vatPayer, currency (read-only), complete: boolean }`.

**New `ErrorCode` values:** `PAYMENT_IN_PROGRESS`, `PAYMENT_ATTEMPTS_EXCEEDED`, `GATEWAY_UNAVAILABLE` (502), `GATEWAY_CREDENTIALS_REJECTED`, `LIVE_PAYMENTS_DISABLED`, `COMPANY_INCOMPLETE`, `NOTHING_DUE`, `PAYMENT_AMOUNT_MISMATCH`, `REFUND_REASON_REQUIRED`, `REFUND_TOO_LARGE`, `REFUND_NOT_RESOLVABLE`, `INVOICE_EXISTS`, `DOCUMENT_NOT_READY`, `NUMBER_SERIES_INVALID`, `NUMBER_GOES_DOWN`. Reused: `REFUND_UNAVAILABLE` (only when no tender can serve it, e.g. credit for an anonymised profile), `REFUND_TARGET_UNAVAILABLE`, `PAYMENT_METHOD_UNAVAILABLE`, `BOOKING_BLOCKED`, `BOOKING_NOT_HELD`, `PRICE_CHANGED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_FAILED`, `RATE_LIMITED`.

**Client impact:** web `npm run generate-api`; mobile regenerates in `verify`; `api/openapi.json` re-dumped (CI's `git diff --exit-code`). The notification route is excluded from the OpenAPI document (`@ApiExcludeEndpoint`): no client has any business calling it.

## 5. Business rules per service

### 5.1 `LedgerService` (`src/sales/ledger/ledger.service.ts`, T1)
```ts
post(tx: TenantTx, t: {
  kind: LedgerTransactionKind
  actor: { kind: ActorKind; staffId: string | null }
  occurredAt: Date
  entries: readonly { account: AccountRef; amountMinor: number; orderDuePartId?: string; bookingId?: string }[]
}): Promise<{ transactionId: string } | null>   // null when every amount is 0
// AccountRef = { kind:'order', orderId } | { kind:'customer_credit', profileId } | { kind:'benefit_provider', providerId } | { kind:'system', system: LedgerAccountKind }
```
Refuses an unbalanced set before the database; resolves accounts (`createMany skipDuplicates` under the partial uniques, then read); bumps `version` on owner accounts (`updateMany where version`; 0 rows → the caller's 409 `CONFLICT`). `balances.ts` holds the raw reads of §2.2, static SQL with parameters, `centre_id = app_current_centre_id()` as well as RLS. Everything is bigint in SQL and converted with a safe-integer assert.

### 5.2 Notification (XC-9, `src/payments/notifications/comgate-notify.controller.ts`)
Parsed by hand: `ValidationPipe`'s `forbidNonWhitelisted` would refuse Comgate's many optional fields, so the parameter is `unknown` (`parseNotification`). `urlencoded` and JSON, 64 KB limit, registered like `siteDetailsJson` in `app.setup.ts`. **Body logging is off for this route and for `PUT /payment-gateway`** (`LOG_BODY_ENABLED=true` would otherwise write the secret, the customer's name and e-mail): a `@NoBodyLog()` decorator, proven by `logging-pii`.

**In this order, and nothing is written before step 3:**
1. **Source IP** (`gateway.acceptsSource(req.ip)`, honouring `TRUST_PROXY`) against `COMGATE_NOTIFY_IPS` (CIDR list, default the published two; Joi: no loopback in production). Refused → 403 `FORBIDDEN`, an id-only warning log.
2. **Parse**, then find the account: under `TenantDb.run` on the **centre from the address** (RLS), by `merchantId`, archived ones included; then `timingSafeEqual` over the decrypted secret. Unknown merchant or wrong secret → the same 403 (nothing tells which).
3. **Record** `PaymentGatewayEvent` (`createMany skipDuplicates`, key `transId:status`, `sourceIp`, no payload). Already `processedAt` → 200 at once.
4. **Status call**, outside any transaction, with that account. Failure → 503 (Comgate retries; the event stays unprocessed).
5. **Apply** (`applyPaid` / `applyCancelled`, §5.3) and stamp the event `processedAt`, `outcome`, in one transaction. Unknown `transId`: 200 `ignored_unknown` (a shop sharing the connection would otherwise retry 1000 times). Apply failure → 503.

**The notification's own `status`, `price` and `test` are never used:** only the status response decides.

| Situation | Answer |
|---|---|
| Foreign IP, wrong merchant or secret | 403, empty |
| Bad body | 400, empty |
| Processed, duplicate, unknown, mismatch, `AUTHORIZED` (logged, no preauth in v1) | 200 `OK` |
| Status API or database failing | 503 |

**IP list changes** cannot lose money, since reconciliation polls (§5.5). `ComgateIpsCheckTask` (daily) fetches the published list and logs an error when it differs from the env (`COMGATE_NOTIFY_IPS_CHANGED`). It does not self-update: changing a security allow-list stays a deliberate operator action, and the cost of a delay is a poll a minute later.

### 5.3 `PaymentConfirmer` (T5)
```ts
sync(centreId: string, paymentId: string, source: 'notification' | 'reconcile' | 'return'): Promise<GatewayEventOutcome>
```
Status outside a transaction; then in one transaction `applyState(tx, payment, state)`:
- **Validate first:** `reference` = `Payment.id` or the stored transaction id matched; `amountMinor`, `currency` and **`testMode`** equal the payment's. Any difference → `mismatch`, nothing applied, error log `PAYMENT_MISMATCH` (Sentry). **A test payment must never confirm a live booking**; this is the check that stops it.
- **Exactly once:** `updateMany where id and status in (created, pending, cancelled, failed)` to `paid`; count 0 → already applied, return `duplicate`. The rest runs only for count 1: `ledgerTransactionId` is unique as the second guard, `(provider, transactionId)` the third. Lock order: the orders, by id, **before** this update.
- `paid` then `cancelled` from the gateway: no change, error log. The API documents `PAID` as final; a chargeback has no API.
- `cancelled`: `Payment.cancelled`, hold shortened (§2.5).
- Writes for `paid`: §2.5's confirmation when `heldOrderId`; allocation and posting; `syncPaid`; receipt row; surplus or late money → `refund` with `initiator: system`.

**Three callers, one path:** the notification, the reconcile task, and `POST /me/payments/:id/refresh` from the return page (at most once per 5 s per payment, else the stored state). The return URL itself carries no authority: `/payment/return/:paymentId` reads our API, signed in, own payment only (404).

### 5.4 `PaymentsService` (T5)
`startForHeldOrder`, `startForOrder`, `startForDebts` share `startAtGateway(paymentId)` (steps 2–3 of §2.5). `cancel`: `gateway.cancel`; `cancelled` → apply; `not_cancellable` → `sync`. A customer's payer details are read at the moment of creation and not stored by us: `fullName`, `email` or `phone`, `lang`, `country` (from `CentreCompany`) go to Comgate as its API requires, and appear nowhere in our columns or logs (§17: named in the privacy notice).

### 5.5 Workers (`src/payments/cron/`, ADR-0057)
`PaymentsWorkTask`, every minute, per centre in `TenantDb.run` steps, gateway calls outside; a centre that fails is logged by id and skipped; non-zero exit at the end. Run by `src/cron/payments-work.ts`; `PaymentsCronModule` boots alone.
1. **Reconcile:** `pending` older than 2 min → `sync`, oldest first, at most 100 per centre per run, every 2 min for the first hour, then hourly up to 8 days, then an error log. `created` older than 5 min → `failed`.
2. **Send refunds:** claim `pending` → `sending` in its own commit, call, write the outcome (§2.7). `sending` older than 10 min → `needs_check`. `accepted` writes the credit note and the outbox path.
3. **Render documents:** `renderedAt` null, oldest first, at most 100 per run, then the outbox row.

**Suspended centres:** reconcile and render run; refunds wait (ADR-0057's skip applies to the part that moves money).

`ComgateIpsCheckTask`, daily, `src/cron/comgate-ips-check.ts`.

### 5.6 Cancellation, no-show, move (T2)
`CancellationService.refund` passes `initiator`; the refusal message stays for the one case left. The customer path uses the policy's target and `customer_cancelled`. Staff paths use `body.refund`, default target from the policy; RES-7's free cancellation defaults reason `closure`. `BookingMoveService.move` already asks in the right order; it adds `syncPaid` after `bookingMoved`. **A cancel or move of a `held` order with a live payment is impossible**: only confirmed bookings get there.

### 5.7 Mappers
`PaymentMapper`, `RefundMapper`, `DailyPaymentsMapper`, `BillingDocumentMapper`, `CompanyMapper`, `PaymentGatewayMapper`: injectable, no database. `DailyPaymentsMapper.toRow(row, extra: { customers, staff, labels })`; the query budget is fixed: rows, their count, one read per label type, two group-bys.

## 6. Concurrency, tenancy and audit
- **RLS:** forced on all new tables; the notification route resolves the centre from the address and every read runs under it, so **another centre's merchant id finds nothing**. Keys are unique per centre, never across.
- **"Is this mine?" (XC-3):** `/me/*` by the caller's profile and its merged ids; another customer's → 404. Staff ids of another centre → 404.
- **No external call in a transaction:** `create`, `status`, `cancel`, `refund`, `verify`, PDF storage. Each is a manual-transaction route or worker step.
- **Locks:** `lockOrder` on every order, ascending id, first; then the guarded `Payment` update; then bookings by their version check. Booking paths already lock the order first. `NumberSeries`'s `UPDATE` is last in the transaction, because it holds a row until commit.
- **Double submit:** `clientRequestId`; the partial unique on live payments for a held order.
- **Audit:** `AuditedEntity` gains `CentreCompany`, `NumberSeries`, `PaymentGatewayAccount` (`{ merchantIdMasked, testMode }`, admin §2.5), `Payment` (desk only: tender, amount, ids), `Refund` (amount, target, tender, reason code, `hasNote`), `BillingDocument` (invoice issue: number, kind, **no buyer**), `DuePartWriteOff`. Categories: the last four `money`; the first three `settings`. `AUDITED_WRITES` lists every new route. Online payments are not audit entries: they have no staff actor, and ADM-5 is staff actions.
- **No personal data in logs (NFR-11):** ids only; no secret, payload, name, e-mail or buyer. A canary test covers notify, create and invoice.
- **No card data (XC-13):** no route, DTO or column can carry one; the fake's page is the only form, on another origin. `Payment` stores nothing from the gateway's `cardNumber`, `payerAcc`, `payerName`.

## 7. Seams and changes to existing code

### 7.1 Settlement
`settlement.module.ts`: `useClass: LedgerSettlement`, which injects `LedgerService`, `RefundsService`, `BillingService`. `interim-settlement.ts` is deleted (knip), and `test/sales/interim-settlement.e2e-spec.ts` becomes `ledger-settlement.e2e-spec.ts` with **every interim case kept where its meaning stands** and charge-part debt added. `order-fixtures.ts`'s `paid` and `test/utils/booking.utils.ts` post through the ledger. 33 suites mention `confirmed_paid`; T1 owns getting them green, and a suite that asserted "fees only" debt is changed with a one-line reason in the running notes.

### 7.2 Benefit cards
§2.12. `benefit-reason.source.ts`'s `settledByOthersMinor`. `declare` from the snapshot. `screen-reception-payment`'s MultiSport is dropped (D2). `PaymentMethods.tsx` gains the gateway tiles beside its existing two.

### 7.3 Check-in and calendar
`paymentReasons` unchanged: it reads the port. Attention unchanged: it reads settled. Panel and hover read `outstandingByBooking` for ended bookings. `completeIfDone` through `syncPaid`.

### 7.4 GDPR (§7.3 of that design, binding)
- `PERSONAL_DATA_MAP` gains `payment` (kept; in copy), `payment_part` (kept), `payment_refund` (`anonymised`: `note`, `updated_by`; in copy), `billing_document` (`deleted_unless_retained` for the PDF, row kept; in copy), `ledger_account` and `ledger_entry` (kept; credit in copy), `payment_gateway_event` (kept: no link), `ledger_transaction` (kept).
- `CustomerDataStep` (new step in `personal-data-steps.module.ts`, injects nothing) clears `updated_by = accountId` on the new tables, blanks `Refund.note`, adds the documents to `documents[]`. **The size check on the copy route is re-done now** (GDPR §2.5: "Payments re-checks it"): `documents` are bounded per profile, or the route streams; the task measures against the current limit.
- **Blockers:** `credit` (balance > 0, self-service refused, admin may `acceptCredit`), `pending_payment` (a live payment, refused in every mode but the job).
- **Copy:** restores the sentence about accounting documents (GDPR D2): "Účetní doklady uchováváme po dobu, kterou vyžaduje zákon; ostatní údaje anonymizujeme." Only once documents exist.
- **Figures** in `erasure-figures.e2e-spec.ts` stay equal with a ledger under them.

### 7.5 Merge (ADR-0060)
`LedgerProfileMerge` in `PROFILE_MERGE_STEPS`: a duplicate's positive credit moves to the survivor (`profile_merge` transaction); orders follow the existing step. Append-only rows stay on the duplicate, and `/me/payments` reads through `mergedProfileIds`.

### 7.6 Notifications
`MailContent.documents` (§2.13). `booking-mail` source: the confirmation's "zaplatíte na recepci" line branches on the order's real payment (notifications §7.5). `booking_cancelled` states the refund amount and target when above 0, now that refunds exist.

### 7.7 Snapshot and restore (ADR-0034)
Orders and ledger restore as a unit (§2.1). **Two special cases in `restore.service.ts`:** `billing_number_series.next_number` and `year` keep the higher of the snapshot and the current value, or a printed number would be issued a second time; and `payment_gateway_account` restores like any row (ciphertext, `keyRef` must still be in the keyring, checked before start). The restore dialog's caption names what goes: payments and documents after the snapshot date disappear from the system though the money has moved (§13 item 16).

### 7.8 Import (XC-27)
Company and series are canonical-format entities; documents import without series; gateway credentials never. `opening_balance` posts through `LedgerService`. Payment history is not imported.

### 7.9 Later cards
- **credit:** `credit_spend` as a settlement kind (read already prepared), tender in `PaymentMethods` and the desk dialog, wallet screen reading the ledger; surplus could go to credit if a centre asks.
- **passes, vouchers:** `pass_settlement`, `voucher_redeem`, the reserved kinds; `Refund` walk extends.
- **Stripe:** a second `PaymentGateway`, a signed notification, nothing else in `src/payments`.

## 8. Dependency-cruiser rules (`api/.dependency-cruiser.cjs`)

| Rule | From | To (forbidden) | Task |
|---|---|---|---|
| `ledger-private` (new) | `^src/(?!sales/)` | `^src/sales/ledger/(?!ledger\.service\.ts$)` | T1 |
| `sales-public-surface` (changed) | as is | adds `ledger/ledger.service`, `billing/billing.service`, `refunds/refunds.service` to the reachable files | T1, T2, T3 |
| `comgate-behind-port` (new) | `^src/(?!apis/comgate/\|payments/payments\.module\.ts$\|payments/cron/payments-cron\.module\.ts$)` | `^src/apis/comgate/` | T4 |
| `payments-not-from-domain` (new) | `^src/(sales\|booking\|benefit-cards\|customer\|customer-desk\|notifications)/`, except `notifications/cron/notifications-cron\.module\.ts`, which lists the mail source as its class file only (notifications §7.1) | `^src/payments/` | T4 |
| `gateway-cipher-private` (new) | `^src/(?!payments/gateway-account/)` | `^src/payments/gateway-account/gateway-secret\.cipher\.ts$` | P2-T2 |
| `gateway-credentials-in-payments` (new) | `^src/(?!payments/)` | `^src/payments/gateway-account/gateway-credentials\.service\.ts$` | P2-T2 |
| `billing-rules-pure` (new) | `^src/sales/billing/(document-lines\|retention\|number-pattern)\.ts$`, `^src/sales/ledger/cash-rounding\.ts$`, `^src/payments/documents/billing-pdf\.ts$` | `^(generated\|src/prisma\|node_modules/@nestjs\|node_modules/@prisma)` | T3, T7 |
| `pdfkit-only-in-billing-pdf` (new) | `^src/(?!payments/documents/billing-pdf\.ts$)` | `pdfkit` | T7 |
| `booking-public-surface` (changed) | as is | adds `booking/settlement/booking-settlement.service` (T3) and `booking/bookings/booking-payment.service` (T5) | T3, T5 |

`sales-not-to-booking` is unchanged and still holds: `LedgerSettlement` reads booking tables through Prisma. The web's `features-not-to-each-other` is unchanged; `features/payments` is its own feature, with the desk dialog in `components/payment/` so check-in, calendar and customers can reach it.

## 9. Seed (`api/prisma/seed/payments.seed.ts`, and `ledger.seed.ts` called by earlier seeds; T9)
Idempotent. Earlier seeds that write `confirmed_paid` post a real order charge and payment through a seed helper over the same pure posting builder, and every other confirmed order gets its `order_charge`, so all figures on the seeded calendar stay what they were.

- **jih:** `CentreCompany` "Sportcentrum Jih s.r.o.", IČO, DIČ, VAT payer, address; series `JIH-{YYYY}-{NNNNNN}` next 123, `F{YYYY}-{NNNN}` next 33, `O{YYYY}-{NNNN}`; Comgate account, merchant `123456` and a dev secret, encrypted with the dev key, **`testMode` true**, against the fake.
- **sever:** company and series, EUR, **no gateway**: online not offered (PAY-1), desk works.
- **Card lines:**
  - A held 400 CZK Squash paid by card → one ledger transaction, `confirmed_paid`, receipt `JIH-2026-000123`.
  - The same notification twice, and one from a foreign IP, are **test flows** (T5, QE), not rows.
  - Desk today: 3 cash (1 200 CZK) by `test-reception`, 2 terminal (700 CZK) by `test-reception-refund`.
  - A refund: 400 CZK to credit by `test-reception-refund`, reason `closure`, with its credit note.
  - One `needs_check` and one `failed` gateway refund, for the "Vrácení" screen.
  - An invoice: "Firma s.r.o.", IČO 12345678, DIČ CZ12345678.
  - `test-customer-debt`'s fee stays a debt; a played unpaid pay-later booking for `test-customer-trusted`, so charge-part debt can be seen.
  - An anonymised profile with an open fee, for "Nezaplaceno" (reuses `customer-data.seed.ts`'s).
  - `test-customer` with a confirmed unpaid pay-later order, to pay online.
- **Card lines moved:** "only 100 drawn from credit" and the top-ups stay with credit.

`.example.env`, `test/config/.env.test`: `COMGATE_API_URL`, `COMGATE_NOTIFY_IPS`, `PAYMENT_SECRET_KEYS`, `PAYMENT_SECRET_KEY_ID`, `PAYMENT_EGRESS_IPS`, `PAYMENTS_LIVE_ALLOWED`, all in Joi and `AppConfigService`. No secret in the repo but dev placeholders that Joi refuses in production.

## 10. Web (strict)

**Routes:** `PAYMENT_RETURN_ROUTE` `/payment/return/:paymentId`; `MY_PAYMENTS_ROUTE` under the account; `RECEPTION_PAYMENTS_ROUTE` `/reception/payments` ("Platby dne"); `REFUNDS_ROUTE` `/reception/refunds` (Refund permission); `ADMIN_COMPANY_ROUTE` `/admin/company` ("Firma a platby").

**`screen-booking-checkout`** → `features/checkout/`:
- `PaymentMethods.tsx` gains, from `remainderMethods` only: the device wallet tile (`utils/deviceWallet.ts`: `window.ApplePaySession.canMakePayments()`; Google Pay on Android and Chrome per the drawing, hidden elsewhere), "Karta nebo bankovní převod".
- The button "Zaplatit 370 Kč" calls `/pay`, then `window.location.assign(redirectUrl)`. Caption "Údaje o kartě zadáte na zabezpečené stránce platební brány." stays.
- `pendingPayment` on reload: "Platba už probíhá" with "Pokračovat v platbě" and "Zrušit platbu" (G-P1).
- `useReleaseOnLeave.ts` (`pagehide` sends `POST /bookings/orders/:orderId/hold/deferred-release`, which ends the hold 30 s later unless the customer's `GET` of the order comes back first; 1dfb8eb, 8da5bd7): redirecting to Comgate **is** leaving the page. Before `window.location.assign`, the checkout's query data is marked as paying, so `live()` answers false and nothing is sent. The server's guard is the guarantee, this is the courtesy: `deferRelease` answers 409 `PAYMENT_IN_PROGRESS` like `release`, and the sweep never ends a hold with a payment in flight. Back from the payment, the hook works as today.

**`features/payment-return/PaymentReturnView.tsx`** (G-P2): polls `refresh` while pending (every 3 s for 2 min, then a message that it continues in the background). Paid → "Zaplaceno" and the booking. Cancelled → back to checkout with the countdown. Returned → "Platba dorazila po vypršení rezervace. Vracíme ji." Failed → retry or desk. **Never says paid from the URL.**

**`screen-reception-payment`** → `components/payment/TakePaymentDialog.tsx`: items preselected, method chips (short fixed set: Hotově, Terminál, either or both), amounts per method, "Přijato hotově" and "Vrátit" from `preview`; "Přijmout 185 Kč". Disabled while saving; a stable `clientRequestId` per open. Print or e-mail nothing here: the receipt shows as a link with its number once ready. Reached from `bookingActions.ts`, `NewBookingDialog.onCreated`, the check-in row, customer card "Přijmout platbu" (CUS-3), "Nezaplaceno".

**Refund section** → `components/payment/RefundFields.tsx`, inside `CancelDialog`, `NoShowDialog`, `MoveConfirmDialog`, shown when the preview's `refundMinor > 0`: amount (server), split by tender in plain lines ("120 Kč na kartu přes Comgate", "80 Kč hotově"), target (Na kredit / Na původní platbu), "Důvod" as `AppSelect`, note when `other`. Without the Refund permission: the existing refusal text and no submit. The drawn "refund unavailable" state (G-R20) now only appears for the true case.

**`features/refunds/`** (G-P4): `RefundsView.tsx`: "Ke kontrole" (`needs_check`, `failed`) first; a row: amount, customer, reason, status; "Proběhlo" / "Neproběhlo" with the instruction to look in the Comgate portal; "Vrátit znovu" on a failed one. `CreateRefundDialog.tsx` from a payment's detail.

**`screen-reception-daily-payments`** → `features/daily-payments/`: date, **staff `AppSelect`** (open-ended list, D3), "Export CSV", table as drawn, then plain lists "Podle způsobu platby", "Podle personálu", "Hotovost": `Přijato`, `Vráceno`, `Celkem`. **No tiles, no opening float, no "očekávaný stav".** Rows open `DeskPaymentDto`'s drawer: documents, "Vrátit", "Vystavit fakturu". Second tab "Nezaplaceno" (G-P5).

**`screen-admin-company-payments`** → `features/company/`: per-field `AutosaveCell.tsx`, moved from `features/booking-rules/` to `components/form/` because features may not import each other (loader → check / X with tooltip, owner's rule); no "Uložit změny"; VAT rates read-only; series rows, three; "Platební brána Comgate": masked id, mode, change date, "Změnit klíče" dialog, "Odpojit"; a setup block with the notification URL and IPs (copy buttons); "Nabízené platební metody" reads the `POST …/test` answer, not toggles, because the merchant decides these in Comgate's portal (D4); "Přepnout" disabled with "Ostrý provoz zatím není povolen" when `liveAllowed` is false.

**Account:** `features/account/MyPaymentsView.tsx` (G-P6): payments with documents, status, "Vystavit fakturu" (`InvoiceDialog.tsx`, company fields). Debt notice gains "Zaplatit online" where a gateway exists. Upcoming unpaid booking: "Zaplatit online".

**Activity form** (`features/catalogue`): "Platba online" switch, autosave. **Add-on form:** VAT rate `AppSelect`, "Podle ceníku" default.

**`docs/testing-guide.md`:** "Platba online", "Přijmout platbu", "Vrácení peněz", "Platby dne", "Doklady", "Firma a platby", noting the fake gateway's page in the live copy.

### 10.1 Deviations from the mockups (each gets its strict-mode line in the running notes)
- **D1** The device wallet does not open its sheet on our page: the tile redirects to Comgate with the wallet method. The in-page sheet is Comgate's Checkout SDK, which requires per-domain Apple and Google approval on every centre host and script CSP without nonces (ADR-0051 keeps ours strict). Redirect is documented, satisfies XC-13 and PAY-6. The SDK remains a later upgrade behind the same port.
- **D2** MultiSport is not a method in the payment dialog (benefit §7.2: one path for confirming cards).
- **D3** Daily summary: no KPI tiles (owner's rule), no opening balance or expected state (the system does not know the float; PAY-5 asks for lists), staff filter a dropdown (owner's rule), MultiSport and "Z kreditu" rows wait for their source in this phase.
- **D4** Method toggles on the company screen become a read-only list.
- **D5** A third series, "Opravné doklady". Autosave replaces "Uložit změny" (admin §2.5).
- **D6** "Kredit", "Permanentka", voucher code at checkout appear with their cards, not here. Credit in the dialog likewise.
- **D7** Bank buttons are not drawn by us: "Karta nebo bankovní převod" on Comgate's page is what PAY-6's "where the gateway supports them" gets.

### 10.2 Gap drawings (the orchestrator draws them with `/generate-mockups` in gap mode before the web tasks; strict forbids building without)
- **G-P1** Checkout with online payment only; online plus at-desk; with a benefit remainder; live-payment resume; attempts used up; gateway unavailable.
- **G-P2** Return page: waiting, paid, cancelled, failed, returned, still-waiting.
- **G-P3** `TakePaymentDialog` without MultiSport: cash with change, split, a partial amount, an anonymised person, saved with the receipt link, `NOTHING_DUE`. Refund section in the three dialogs with split and dropdown, without permission.
- **G-P4** "Vrácení" screen with its four statuses and resolve; `CreateRefundDialog`.
- **G-P5** "Platby dne" with lists instead of tiles, filter open, a refund row, empty day, a test row, phone. "Nezaplaceno" tab, with an anonymised row and the write-off dialog.
- **G-P6** "Moje platby" with documents; `InvoiceDialog`; debt notice with "Zaplatit online".
- **G-P7** "Firma a platby" autosave states, incomplete company banner, three series, the portal setup block, the credentials dialog (verifying, refused), test mode, live not allowed, disconnected.
- **G-P8** Receipt, invoice, credit-note PDF layout, with the centre's look (TEN-5), non-VAT payer, test watermark.
- **G-P9** `payment_receipt` and `refund_issued` e-mails (gateway, credit, cash, late money).
- **G-P10** Activity "Platba online"; add-on VAT select.

### 10.3 Copy (binding; cs + en; `{…}` values; neutral; no customer name in a mail)
- Receipt mail: subject "Doklad o platbě {number}", "Platbu {amount} jsme přijali. Doklad je v příloze."
- Refund mail, gateway: "Vrácení {amount} jsme zadali platební bráně. Na účet dorazí podle lhůt vaší banky." **Never a date, never "vráceno"** (§2.8).
- Refund mail, credit: "{amount} jsme vrátili na váš kredit u {centre}." Cash: "{amount} vám bylo vráceno hotově na recepci." Terminal: "… na kartu přes terminál na recepci."
- Late money: "Platba {amount} dorazila po vypršení rezervace. Celou ji vracíme platební bráně; termín už není držený."
- Staff statuses: `accepted` "Zadáno" for a gateway refund and "Vráceno" for a cash, terminal or credit refund, also in "Moje platby" (Owner delegated, 2026-10-31), `needs_check` "Zkontrolujte v Comgate", `failed` "Nepovedlo se", `pending`/`sending` "Zadává se".
- "Moje platby" stays a row in Profil; there is no fourth tab (Owner delegated, 2026-10-31).
- All `errors.<CODE>` in cs and en.

**Checklist (strict):** tokens only; `--mui-*` asserted on the pay button, a status chip and a daily row's amount; ≥ 44 px on tiles, chips, rows and the dropdown; skeleton after 300 ms; every figure from the server; every string through `t()`.

## 11. Tasks

At most 3 in parallel. **A:** P2-T1 ∥ P2-T2 ∥ T1. **B:** T2 ∥ T3 (after T1). **C:** T4 ∥ T7 (T7 after T3). **D:** T5 (after T2, T3, T4, P2-T2). **E:** T6 ∥ T8. **F:** T9. **Gap drawings before G.** **G:** P2-T3 ∥ W1 ∥ W2. **H:** W3 ∥ W4. **I:** QE, then the XC-23 review (S1). Each task appends to the LOCKED plan's `## Implementation notes (running)` and commits from a private index. **Per-task gate:** `npm run ts:check`, `npm run lint:check`, `npm run knip` in the touched workspace plus the touched tests; `node scripts/verify.mjs` and `npm run test:e2e:pg` at each phase end. **Tokens** as calendar §12 (`tok`, `$ADMIN`, `$REC`, `$SREC`, `J`, `S`), plus `$REF` for `test-reception-refund`, `$CUST` for `test-customer`. **Fake:** `npm run fake:comgate` is up from T4's evidence on.

**P2-T1 (api-dev): company and series.**
- Files: `prisma/schema.prisma`, `*_company_gateway`, `docs/erd.md`; `src/centre/company/*` (`company.controller.ts`, `.service.ts`, `.dto.ts`, `.mapper.ts`, `config.ts`), `src/sales/billing/number-series.service.ts`, `number-pattern.ts`; `src/platform/centres/platform-centres.service.ts` (default rows); `src/audit/audit.service.ts`, `src/audit/log/audit-categories.ts`; `AddOn.vatRateBp` in `src/catalogue/add-ons/*`, `src/pricing/engine/*`.
- Interfaces: `NumberSeriesService.next(tx, kind, issuedAt, timezone): Promise<{ seriesId, number }>`, `formatNumber(pattern, year, n)`.
- Tests: `test/centre/company.e2e-spec.ts`; `test/sales/number-series.e2e-spec.ts` (atomic take, rollback leaves no gap, parallel takes on pg, the year turning in centre time, lower → 409, trigger refuses a direct decrease); patterns; add-on rate in the quote and its fingerprint.
- Evidence (`$J`, `$ADMIN`): `PATCH /company {"legalName":"…"}` → 200; psql: one audit row; `PATCH /number-series/receipt {"nextNumber":1}` → 409 `NUMBER_GOES_DOWN`.

**P2-T2 (api-dev): gateway account.**
- Files: `src/payments/gateway-account/*` (`gateway-secret.cipher.ts`, `gateway-credentials.service.ts`, `payment-gateway.controller.ts`, `.service.ts`, `.dto.ts`, `.mapper.ts`), `src/config/{schema.ts, app-config.service.ts}`, `.example.env`, `api/.dependency-cruiser.cjs`, a stub `verify` until T4 (MSW).
- Interfaces: `GatewayCredentialsService.active(tx, provider)`, `.forAccount(tx, accountId): Promise<GatewayCredentials>`.
- Tests: cipher round trip, wrong AAD fails, old `keyRef` decrypts; replacement archives; `GET` never holds the secret (response and audit scan); `LIVE_PAYMENTS_DISABLED`; `COMPANY_INCOMPLETE`; `logging-pii`.
- Evidence: `PUT` then `GET` shows only the mask; psql: `secret_ciphertext` holds no plain secret; `grep` over the api log finds no secret.

**T1 (api-dev): ledger core and binding.**
- Files: `prisma/schema.prisma`, `*_ledger`, `docs/erd.md`; `src/sales/ledger/{ledger.service.ts, balances.ts, posting.ts, cash-rounding.ts}`; `src/sales/settlement/{ledger-settlement.ts, settlement.port.ts, settlement.module.ts}`; delete `interim-settlement.ts`; `src/booking/customer-summary/customer-bookings.reader.ts` (charge parts); `reception-booking.mapper.ts`, `my-bookings.mapper.ts` (`outstandingByBooking`); `test/sales/*`, `test/utils/*`, the suites of §7.1; seed helper for the existing seeds, enough for them to stay green.
- Interfaces: §5.1; §2.2's table; `bookingConfirmed`, `bookingCancelled`, `bookingMoved`, `bookingNoShow`, `benefitCardsConfirmed`, `benefitCardsUndone` posting per §2.3 (`refund` still `unsupported` for original method until T2).
- Tests: `test/sales/ledger.e2e-spec.ts`: zero-sum trigger, credit-negative trigger, append-only as `bts_app`; `ledger-settlement.e2e-spec.ts`: **the §2.3 table case by case with balances**, including a two-court order where one cancels (§18.5, charge share written down, no debt), a move of one court in a paid order leaving the other fully paid, a fixed fee above the total, a played unpaid pay-later as debt, an unconfirmed benefit use not debt, an expired hold posting nothing; `otherDebtMany`; `owedPastDueOf` a fixed number of reads; `tenancy-invariants`; `pg` lists the ledger suites.
- Evidence (`$J`): the seeded calendar shows the same paid and unpaid blocks as before; psql: `select sum(amount_minor) from ledger_entry` = 0; `GET` the panel of a played unpaid booking → `customerDebtMinor` > 0.

**T2 (api-dev; after T1): refunds in the ledger; move, cancel, no-show.**
- Files: `src/sales/refunds/{refunds.service.ts, refund-split.ts}`, `*_payments` (Refund tables, with T3's), `src/auth/authorization/staff-permissions.ts`, `src/booking/cancellation/cancellation.service.ts`, `src/booking/desk/{booking-fees.service.ts, booking-fees.dto.ts, booking-move.service.ts, booking-move.dto.ts, staff-fee-preview.ts, reception-bookings.service.ts}`, `src/booking/rules/booking-rules.service.ts`, `src/customer-desk/merge/profile-merge.module.ts` + `src/sales/ledger/ledger-profile-merge.ts`.
- Interfaces: `RefundsService.request(tx, { orderId, bookingId, amountMinor, target, initiator, reason, note, staffId }): Promise<'done' | 'unsupported'>`, `.split(tx, …)`, `.canRequest`; `refund-split` pure.
- Tests: `test/booking/cancellation.e2e-spec.ts`, `booking-fees`, `booking-move` updated: a paid booking cancelled with fee → refund to credit, balances, `creditBalance`; to original on gateway money → `pending`; a customer on desk money → `refund_unavailable`; staff on cash → `accepted`, drawer out; a no-show of a completed paid booking; a move down refunds, a move up unpaid; reason required; 403 without permission; anonymised → no credit; a sibling's money untouched; the merge moves credit.
- Evidence (`$J`, `$REF`): paid seeded booking: `POST /reception/bookings/<id>/cancel` with `refund {target:"credit",reason:"closure"}` → 200, panel shows no refused state; psql: `Refund accepted`, entries balance; as `$REC` (no permission) → 403.

**T3 (api-dev; after T1): desk payments and billing.**
- Files: `*_payments`, `*_billing`, `docs/erd.md`; `src/sales/payments/{payment-posting.service.ts, allocation.ts}`; `src/sales/billing/{billing.service.ts, document-lines.ts, retention.ts}`; `src/booking/settlement/booking-settlement.service.ts`; `src/payments/desk/*` (`desk-payments.controller.ts`, `.service.ts`, `.dto.ts`, `.mapper.ts`, `write-off.service.ts`), `src/payments/payments.module.ts`, `src/app.module.ts`, `src/common/dto/error.dto.ts`, `api/.dependency-cruiser.cjs`.
- Interfaces: `PaymentPostingService.settle(tx, payment, parts, actor)`, `BillingService.issueReceipt(tx, payment)`, `.issueCreditNote(tx, refund)`, `.issueInvoice(tx, payment, buyer, actor)`; `BookingSettlementService.syncPaid(tx, ids, actor, now)`; `documentLines(parts, lines, vatPayer)`.
- Tests: `test/payments/desk-payments.e2e-spec.ts`: single, split, partial, multi-order, a debt, `clientRequestId` replay, `NOTHING_DUE`, rounding both ways at CZK and none at EUR, `syncPaid`, `completeIfDone` of a played booking, **anonymised profile by `orderId` works and prints no name**, merged duplicate, company gate, sever cannot see jih's parts; `document-lines` (pure: rates, remainder, non-payer); audit entries, no personal value; `immutable` trigger; invoice once; `open-items`; write-off.
- Evidence (`$J`, `$REC`): `GET /reception/payments/due?bookingId=<id>`; `POST /reception/payments` cash 37000 → 201; repeat → same ids; panel `state: paid`; psql: series moved by one; `POST /reception/payments` for the anonymised `orderId` → 201.

**T4 (api-dev): gateway port, adapter, fake.**
- Files: `src/payments/gateway/payment-gateway.port.ts`; `src/apis/comgate/{comgate.gateway.ts, comgate.mapper.ts, comgate.errors.ts, comgate.module.ts}`; `src/config/*`; `test/mocks/fake-comgate/{state.ts, comgate.mock.ts, server.ts}`, `test/mocks/server.ts`, `package.json` (`fake:comgate`), `knip` entry, `.wiki/dev-environment.md` via the report; `docker-compose` untouched.
- Tests: `test/payments/comgate-gateway.e2e-spec.ts` (MSW): request shape incl. Basic auth, `label` ≤ 16, `test`, `expirationTime`, wallet methods; every documented code mapped; timeouts; extra fields; JSON and form notification parse; `acceptsSource` with CIDR.
- Evidence: `npm run fake:comgate`; `POST /payment-gateway/test` as `$ADMIN` → `{ok:true,methods:[…]}`; a wrong secret → refused.

**T5 (api-dev; after T2, T3, T4, P2-T2): online payment.**
- Files: `src/payments/{payments.service.ts, payment-confirmer.ts, payments.controller.ts, payments.dto.ts, payment.mapper.ts}`; `src/payments/notifications/comgate-notify.controller.ts`, `src/app.setup.ts`, `@NoBodyLog`, `src/logging/*`; `src/payments/cron/{payments-work.task.ts, comgate-ips-check.task.ts, payments-cron.module.ts}`, `src/cron/{payments-work.ts, comgate-ips-check.ts}`; `src/booking/bookings/{booking-payment.service.ts, bookings.service.ts, checkout.service.ts, bookings.dto.ts}`, `booking-availability.enum.ts`, `src/benefit-cards/desk/benefit-reason.source.ts`, `src/sales/orders/orders.service.ts` (live-payment guard), `Activity.paymentMethods` in `src/catalogue/activities/*`, `src/auth/route-access.ts` and the suspended allowlist.
- Interfaces: §5.2–§5.5.
- Tests: `test/payments/notify.e2e-spec.ts`: **foreign IP 403, wrong secret 403, other centre's merchant 403, same notification twice → one ledger transaction, one receipt, one mail, parallel on pg**, status API down → 503 then a retry works, status says pending → nothing applied, mismatch on amount and **`test`** → nothing applied, unknown `transId` 200, suspended centre processes; `online-payment.e2e-spec.ts`: full hold flow, hold extended past 35 min, draft frozen, release refused, cancel shortens, third attempt, late money refunded with no booking, stale but stored `held` honoured, one of two courts expired → all refunded, push lost → reconcile confirms, return-page refresh, multi-court allocation, benefit remainder, debt across orders, surplus refund, blocked, company gate, method off for an activity, below the minimum, `sever` not offered; `withCards` prepay opens.
- Evidence (`$J`, `$CUST`): `POST /bookings/orders/<id>/pay` → 201 with a fake URL; open it, "Zaplatit"; psql: `payment paid`, booking `confirmed_paid`, one document `JIH-2026-000123`, zero-sum; `curl -X POST …/__control/notify/<trans>?times=2` → still one transaction; `curl` the notify route directly from a foreign `X-Forwarded-For` under `TRUST_PROXY` → 403; drop a push, run `payments-work`, booking paid.

**T6 (api-dev; after T5): gateway refunds.**
- Files: `src/payments/refunds/{refund-sender.ts, refunds.controller.ts, refunds.dto.ts, refund.mapper.ts}`, the task's step, `src/sales/refunds/refunds.service.ts` (resolve, reversal).
- Interfaces: §2.7, §5.5 step 2.
- Tests: `test/payments/gateway-refunds.e2e-spec.ts`: accepted; 1402 → failed, reversal, overpaid, re-issue; timeout → `needs_check`, **not re-sent**; `not_sent` retried then failed; crash in `sending` → `needs_check`; resolve both ways, `accepted → failed`; test mode sends `test`; archived account used; per-payment limit across two refunds; suspended waits; manual refund on active (reopens) and ended (writes down; no debt); audit, permission.
- Evidence (`$J`, `$REF`): cancel a paid online booking with `original_method`; run `payments-work`; the fake shows one refund; `status accepted`; next-refund-unknown scenario → `needs_check`; `POST /refunds/<id>/resolve {"outcome":"failed"}` → reversal; psql zero-sum.

**T7 (api-dev; after T3): documents and mail.**
- Files: `src/payments/documents/{billing-pdf.ts, billing-documents-render.step.ts, billing-documents.controller.ts}`; `src/payments/mail/payment-mail.source.ts`, `src/notifications/{notification-source.port.ts, cron/notifications-send.task.ts, cron/notifications-cron.module.ts}`; `src/booking/notifications/*` (the paid line, the refund line); `src/customer-data/*` (§7.4); `src/documents/*` sweep; `src/platform/snapshots/restore.service.ts` (§7.7); `package.json` (`pdfkit`).
- Tests: PDF: valid, diacritics extractable, no name on a receipt, VAT rows or none, watermark, snapshot not live data (change company, re-render same); `payment-mail.e2e-spec.ts`; `personal-data-map`; retention date per country; the sweep clears buyer and keeps number, refused before `retainUntil` by the trigger; invoice unaltered through anonymisation; export includes documents and its size; erasure blockers; restore keeps the series high.
- Evidence: paid booking → `payments-work` → PDF at `GET /me/billing-documents/<id>/pdf`, `pdftotext` shows the company and number; Mailpit holds the mail with the attachment.

**T8 (api-dev; after T3, T5): daily summary.**
- Files: `src/payments/daily/*`; `api/test/pg/daily-payments-performance.e2e-spec.ts`.
- Tests: `test/payments/daily-payments.e2e-spec.ts`: boundaries in centre time across DST and midnight, methods, staff filter, refunds negative, rows and sums agree, test rows apart, CSV injection and no name.
- Evidence (`$J`, `$REC`): `GET /reception/payments/daily?date=<today>` → 3 cash 1 200, 2 terminal 700, by staff; export `grep -c <customer name>` → 0.

**T9 (api-dev; after T6, T8): seed.** Files: `api/prisma/seed/*`, `api/test/tenancy/tenancy-invariants.e2e-spec.ts` as needed. Accept: seed twice → identical counts; every transaction zero-sum. Evidence: psql per §9.

**P2-T3 (web-dev; after P2-T1, P2-T2, G-P7, G-P10):** `features/company/*`, routes, `StaffLayout.tsx`, the activity and add-on fields, i18n, testing guide, tests. Evidence (agent-browser, test-centre-admin + TOTP): each field autosaves with the check; a lower number shows X with its reason; credentials dialog verifying and refused; only the mask after reload; `--mui-*`; 375 px; copy true: nothing claims live.

**W1 (web-dev; after T5, G-P1, G-P2): checkout and return.** Files: `features/checkout/*` (`useReleaseOnLeave.ts` included), `features/payment-return/*`, `utils/deviceWallet.ts`, `utils/mustPrepay.ts` (comment only), routes, i18n, tests (tile availability; resume; every outcome from MSW; no paid from a URL). Evidence (agent-browser, test-customer, `http://jih.localhost:5173`): book, "Zaplatit", fake page, return shows "Zaplaceno", calendar block neutral; "Zrušit" returns with the countdown; `sever` offers no online; 375 px.

**W2 (web-dev; after T3, T2, G-P3): desk.** Files: `components/payment/*`, `features/reception-calendar/detail/bookingActions.ts`, `NewBookingDialog`, the three dialogs, `components/check-in/reasonRows.ts`, customer card, tests. Evidence (test-reception + TOTP): "Přijmout platbu" from the panel, cash with change, block turns neutral within 5 s; a split; a debt; as test-reception a refund is refused, as test-reception-refund it goes through.

**W3 (web-dev; after T6, T8, G-P4, G-P5): daily and refunds.** Files: `features/daily-payments/*`, `features/refunds/*`, routes, nav, tests. Evidence: figures equal T8's; filter dropdown; CSV; "Nezaplaceno" with an anonymised row, take payment, write-off as admin; `needs_check` resolved.

**W4 (web-dev; after T5, T7, G-P6, G-P8, G-P9): account.** Files: `features/account/*`, debt notice, unpaid booking action, GDPR copy (§7.4), tests. Evidence: PDF opens; invoice issued once; a debt paid online unblocks booking.

**QE (phase end, quality-engineer):** `npm run test:e2e`, `npm run test:e2e:pg`, `node scripts/verify.mjs`, then the real stack per the doctrine with `fake:comgate` running. Authors and commits `e2e/web/specs/payments.spec.ts`; reruns the seed in `afterAll`. Flows: PAY-1 (card, cancel, retry, lost push); XC-9 (double, foreign, spoofed from the shell); PAY-6 (tile availability by emulated device; D1); PAY-2 (each tender, split, double tap); PAY-3 (credit, gateway, cash, needs_check, recording error); BKG-6 and BKG-9 end to end with money; move up and down; PAY-4 (PDF, invoice, mail; anonymised invoice unaltered); PAY-5 (reconcile against the rows entered); ADM-4; BEN-2 remainder online; XC-3; the 8-item checklist at 375, 768, 1024 and 1440 px. **Device handoff:** none for mobile; real Apple Pay and Google Pay sheets and a real Comgate page cannot be exercised without a merchant account: an explicit handoff line in the report (open question).

**S1 (XC-23, before the first real money; owner or an external reviewer, with `security-review`):** threat review of notify, credentials, refund permission, tenant isolation; verification of a real Comgate account per the open question; only then `PAYMENTS_LIVE_ALLOWED=true`.

### 11.1 Security test plan
- **Notification** (§5.2): foreign IP; `X-Forwarded-For` spoof with a strict `TRUST_PROXY`; right IP, wrong secret; right secret, another centre's host; a replay; a forged `PAID` where the status API says pending; a forged amount; a test payment on a live account. None changes a row but the event. Route inventory pins it as the only new `@Public()`.
- **Customer routes** (`expectSignedIn`): no token 401; another customer's `paymentId`, `orderId`, document → 404; a guest cannot pay; `onlineBlocked` refuses; a client-sent amount is refused by the whitelist.
- **Staff routes** (`expectStaffProtected`): no token 401; customer token → unknown-route 404; foreign-centre staff → 404; no `otp` → 403 `TWO_FACTOR_REQUIRED`; reception on admin routes → 403.
- **Refund permission:** reception without it → 403 on every refund route and through cancel, no-show and move; with it → allowed; a role change takes effect at once (ADR-0003).
- **Support** (`expectSupportProtected`): an active grant → 404 on all of it; `SUPPORT_ROUTES` unchanged.
- **XC-3** (`expectForeignCentre404`): payment, part, refund, document, order ids.
- **Whitelist 400s:** unknown fields on all DTOs; `tender: 'gateway'` at the desk; negative or zero amounts; a system-only reason from staff; a bad IČO.
- **Secrets:** the secret and ciphertext absent from every response, audit value, log, CSV and export; `bts_app` cannot update `ledger_entry`; `billing_document_immutable` as `bts_app`.
- **Files:** a PDF of another customer 404; a staff read of a buyer-bearing document logged; `nosniff`.
- **CSV:** formula injection through a centre-entered name.
- **XC-13:** an inventory assertion that no DTO or column name matches `card|pan|cvv` except `card_terminal`, `cardsUsed`, `cardsDeclared`.

## 12. Review focus
- No external call inside a transaction, anywhere; a request transaction never spans the gateway.
- The notification's own fields decide nothing; verification in the stated order; `test` compared.
- Every money write is ledger, cause and document in one transaction, zero-sum.
- `W = T − (S − R)` read after `refund`; no double write-down in a two-court order.
- No retry after an ambiguous refund.
- No customer's account id, name or free text on an append-only row.
- `LIVE_PROFILE` is not applied on the money path.
- `Payment.testMode` and account are pinned; test documents use no series.
- Secrets never leave `gateway-account`; body logging is off on the two routes.
- Copy says "zadáno", not "vráceno", for a gateway refund; no KPI tile; dropdowns for open lists.

## 13. The cases most likely to bite
1. **Comgate's 30-minute minimum against a 15-minute hold.** Without the extension a customer pays for a court someone else has by then. Tests set `holdMinutes` to 15 and pay at minute 20.
2. **`forbidNonWhitelisted` on the notification.** A DTO answers 400 on the first real push, and Comgate retries 1000 times. The fake must send every documented optional field.
3. **A test payment confirming a live booking.** The status response's `test` is compared. So is the amount.
4. **Refund retried after a timeout.** Two refunds, no idempotency key, no status API. `needs_check` exists for this.
5. **`accepted` is not "the money arrived".** It can still fail 14 working days later, by e-mail to the merchant only. Hence `accepted → failed` and the mail copy.
6. **Our IP on the merchant's whitelist.** A new centre's first create fails for no apparent reason; the setup block and `POST …/test` tell them. **Hosting needs a fixed IPv4 egress** and Comgate has no IPv6: a change of egress IP stops every centre at once.
7. **`LOG_BODY_ENABLED=true` in the test environment** writes the merchant secret from every push unless the decorator is on.
8. **Hot rows.** A version check on `revenue` serialises and fails the whole centre (Choice 89). `NumberSeries` holds a row until commit: last in the transaction.
9. **Rewriting `settled` under 33 suites.** Tests rely on the event-based interim. Fixtures first, and each changed expectation with its reason.
10. **Charge parts count as debt from this card on.** Every pay-later customer with an unpaid past booking is suddenly blocked online, and a walk-in's "Zaplatit teď" left unrecorded makes them a debtor once it is played. Correct per ERD Choice 5, and `completeIfDone` plus "Přijmout" are the way out; seed and QE must look at it. The debt notice tells them to pay. **Changed by the owner (2026-11-01, plan's running notes, "QE fixes"):** this line first said "a debtor at once"; `at_desk` now falls due at the end of its slot, as `pay_later` does, so a walk-in booked for next month is not blocked online.
11. **A two-court allocation.** Paying part of a two-court order; cancelling the unpaid court; moving the paid one. Every number from entries, never from a re-walk.
12. **Rounding in the wrong place.** The order settles to the haléř, the drawer to the crown. A difference left out breaks the zero sum at once, which is the point of the trigger.
13. **`ledger_entry.booking_id` on a multi-order debt payment** and allocation when one part has been paid at the desk meanwhile: surplus refund, not an error.
14. **Parallel push and return-page refresh.** Both pass the status check; one wins the guarded update, the other returns `duplicate`. On PGlite this cannot be raced: the pg suite must.
15. **The year turning in centre time** for numbers: the first document after local midnight on 1 January, not UTC.
16. **A restore loses payments after its snapshot** while the money sits at Comgate, and series must not go back. The caption says so; statement reconciliation is P5. Reconcile cannot help: a `Payment` row is gone, and a later push for it ends `ignored_unknown`.
17. **Benefit cards after an online remainder.** `settledByOthersMinor` hard-coded to 0 in one source overstates coverage. And `minutesToAdd` refuses a card on a booking with money on it, which is the rule: say so in the panel, not as an error.
18. **Node resolving `jih.localhost`** in the fake's notification: post to 127.0.0.1 with a `Host` header, and allow loopback only outside production.
19. **The release-on-leave hook and the redirect.** The checkout releases its hold when the page goes, and the redirect to the gateway looks exactly like that. The live-payment guard makes the release a 409, so money is safe either way; a test must prove the hold survives the redirect, in a real browser, past the api's 30 s delay.
20. **Label length.** "Rezervace Kurt 12" is 17 characters: 1–16 is enforced, and it's a create refused at the worst moment.
21. **Anonymised with `updatedBy`** on the new tables: the catalog spec fails until mapped, which is the guard working.

## 14. Questions for the owner
None. Spec, public documentation and earlier designs settle what is built; the calls below are overrulable, and the legal unknowns go to the accountant (§17) and block only going live.

### 14.1 Architect's calls (recorded, overrulable)
1. Hosted page and redirect wallets, not the in-page SDK (D1): less per-domain work, same XC-13.
2. `Payment` + `PaymentPart`; `bookingId` on order entries.
3. Late money always goes back; no reviving an expired booking.
4. Hold grows to 35 min when a payment starts; 3 attempts; 10 min to retry after a cancel.
5. A customer's cancel with `original_method` on desk money is sent to the desk, not silently to credit.
6. Refund reasons are codes; free text only on `other`, on a mutable row.
7. A correction of a desk mistake is a refund with `recording_error`, not a void.
8. A refund on an active booking reopens the debt; on an ended one it writes down, so a refund never creates a debt.
9. Receipts carry no customer name. Credit notes for every refund, also to credit (§17).
10. No IP self-update from Comgate's list; reconciliation makes a delay harmless.
11. `PAYMENTS_LIVE_ALLOWED` as a hard gate for XC-23.
12. A company-incomplete centre cannot record payments. Reception would otherwise get money with no document.
13. PDF stored once, rendered from a snapshot, mail only after rendering.
14. Daily summary drops the drawn opening float and tiles.
15. `AddOn.vatRateBp` lands now, nullable.
16. The system's refund for late money needs no permission: nobody chose it; it is logged as `system`.
17. Cash rounding: CZK to the crown, EUR none, one table.

## 15. ADR drafts (draft, number at wiki-sync)
- **ADR-A — The ledger binding.** `LedgerSettlement` replaces `InterimSettlement` (ADR-0053). Order-account entries carry due part and booking, allocated once at posting. System accounts are one row per centre, unversioned; owner accounts keep ADR-0005's check. Debt = positive rows per (part, booking) past due, except an unconfirmed benefit use; `OrderDuePart.amountMinor` is the plan; `OrderStatus.settled` is unused. A cancel or no-show writes down `T − settled-after-refund`. `bts_app` append-only; restore replaces orders and ledger together. Refines ADR-0005; closes the ADR-0053 interim. *Why:* §18.5 and every recorded contract hold under moves and sibling cancels, with no hot row.
- **ADR-B — One gateway port; Comgate first.** PAY-1's record. `PaymentGateway` is neutral; everything Comgate-specific and everything unverified is in `src/apis/comgate/`; hosted page with `ALL` and the wallet redirect methods; no card data anywhere. A fake gateway in the test tree stands in until a merchant account exists; `COMGATE_API_URL` is fixed in production. Implements PAY-1, PAY-6, XC-13; extends ADR-0001. *Why:* centres keep their contract, and nothing about Comgate leaks past one directory.
- **ADR-C — Notifications are hints.** Order: IP allow-list by env, centre from the address, merchant and secret compared in constant time, event recorded, status API, then one transaction guarded by the `Payment` status. The status response decides, including amount and test flag. A failed step answers 503; a minutely reconcile makes lost or refused pushes harmless. Implements XC-9.
- **ADR-D — Holds and money in flight.** Starting a payment extends the hold past the gateway's own expiry; a live payment freezes the draft; holds still expire by the clock; a stored `held` is honoured even when late; otherwise the money goes back whole. Extends ADR-0052. *Why:* the gateway's minimum is longer than the default hold, and late money must never produce a booking nobody re-checked.
- **ADR-E — Refund lifecycle.** One refund per payment; never sent in a business transaction; claim, then call; `accepted` means accepted; an ambiguous result is `needs_check` and never retried; failures reverse the ledger. Reason codes; a note only on the mutable row. Implements XC-11, PAY-3; clarifies ADR-0063. *Why:* Comgate offers no refund idempotency or status API.
- **ADR-F — Billing documents.** Number in the cause's transaction; a snapshot in an immutable row; a stored PDF rendered once, mail after it; a receipt holds no name; an invoice keeps its buyer through anonymisation until `retainUntil` from a per-country table; test documents outside the series. Resolves GDPR §2.7 point 3; `Document` per ADR-0025.
- **ADR-G — Gateway secrets and the live gate.** AES-256-GCM with AAD and a keyring from the secret store, one decrypting service, write-only API; `PAYMENTS_LIVE_ALLOWED` off until XC-23's review. Implements XC-18, XC-23.
- **ADR-H — Dev stack: a fake Comgate.** `npm run fake:comgate`, port 8091; `COMGATE_NOTIFY_IPS` holds loopback in dev only. Extends ADR-0020.

## 16. Open questions

**This card closes:** First-gateway ADR (PAY-1); Holds while a gateway payment is pending; A played unpaid pay-later booking becomes debt; `SETTLEMENT.owedPastDueOf`; Charge part after a sibling cancel; Online sale paths must call `onlineBlocked` (for payments); Add-on VAT rate; An admin's staff-side free text in refund reasons; `Document.retainUntil` values and the ERD's `BillingDocument` row; "every pay-later booking needs the desk" (check-in); calendar Q1; merge step for credit.

**New:**
- **First contact with a real Comgate account** (none needed to build), the checklist: unit of `price`; `refId` length; a real push's format and source IP; test-mode behaviour; wallet redirect on Apple and Android devices; a refund's response and later e-mail; what a bank transfer after expiry does. Replace the fixtures. Owner: S1, before going live.
- **Fixed IPv4 egress** for the api, `PAYMENT_EGRESS_IPS`. Owner: hosting.
- **Deployment entries** `payments-work` (every minute), `comgate-ips-check` (daily). Owner: hosting.
- **`PAYMENT_SECRET_KEYS` in the secret store**, and a re-encrypt procedure for a rotation. Owner: hosting.
- **Reconciling `gateway_clearing` with Comgate's statements** (`transferList`, `singleTransfer` exist in the API), including late refund failures. Owner: P5.
- **The Checkout SDK** for the wallet sheet on our page (D1), if owners want it. Owner: design, later.
- **Comgate's 5 CZK refund fee** falls on the centre and is invisible to us. Owner: P5.
- **A restored centre** loses payments after the snapshot. Owner: P5 reconciliation.
- **Chargebacks** have no API we can see. Owner: first real case.

**Unchanged:** hosting and the secret store (spec §11 item 4); the GDPR processing contract (item 10).

**Accountant:** §17, replacing spec §11 item 9 and "VAT on a cancellation fee line".

## 17. For the accountant (blocks going live, not building)
Nothing here is asserted as law; each has a place in the code where the answer goes.

| # | Question | What the build does until answered | Where it changes |
|---|---|---|---|
| 1 | Are typical centres VAT payers, and which rates apply to court hire, add-ons, fees, passes and vouchers? | The centre's choice per list and add-on (ADR-0046); nothing preselected | `vat-rates.ts`, price list, `AddOn.vatRateBp` |
| 2 | **What must a receipt contain** in CZ and in SK? Is it a simplified tax document, and for a payer? | Company name, IČO, DIČ, address, number, date, method, items, VAT per rate if payer, total | `templateVersion` of `billing-pdf.ts` |
| 3 | What must an invoice contain; and is one issued beside a receipt a duplicate tax document? Should the invoice replace the receipt, and within what time may one be requested? | Issued on request beside the receipt, with no deadline | `issueInvoice` |
| 4 | **Slovak eKasa:** the spec moves desk sales to P5. Does a Slovak centre (`sever`, EUR) lawfully use a desk record without it before then? | Records only. **A Slovak centre should not go live on desk payments until answered** | Go-live checklist |
| 5 | Is a prepayment for a future booking a taxable event on receipt, and what does a moved or cancelled booking then require? | Receipt at payment, credit note at refund | `issueCreditNote` |
| 6 | Is a refund to credit a credit note at all, or a change in a prepayment? And credit itself: VAT at top-up or at spend? | Credit note for every refund (safe side, reversible in a template) | `issueCreditNote`, credit card |
| 7 | VAT on a cancellation or no-show fee: is a fee for an unused service taxable, and at which rate? | The booking's first price line's rate (existing) | `CancellationService.addFee` |
| 8 | Cash rounding: to the crown in CZK with what document line and VAT? 5 cents in SK? | CZK crown, half up, one line, no VAT split; EUR none | `cash-rounding.ts`, template |
| 9 | Number series: must numbering be continuous per year, separate for each kind, may it restart with `{YYYY}`? | Three series, no gaps in a transaction, restart when the pattern has a year | `NumberSeries`, patterns |
| 10 | Retention: 10 years for all (recalled, GDPR §2.7 point 2)? Slovak period? | End of the 10th calendar year for both | `retention.ts` |
| 11 | Booking a gateway payment: how does a centre account for Comgate's fees and clearing, and is our daily summary enough for it? | Summary lists gross; no fees | P5 |
| 12 | Correcting a mistyped desk payment by a refund + credit note: acceptable? | `recording_error` | Reason handling |
| 13 | Privacy notice: name, e-mail or phone go to Comgate as a processor or independent controller? (for the lawyer, XC-17) | Sent as Comgate's API requires | Centre's text |

## Card update for `/wiki-sync`

- **Status:** Discovery → In progress when `/team-lead` locks the plan; link the LOCKED plan doc. `credit` stays Discovery and starts from §7.9.
- **Mockup anchors:** add G-P1–G-P10 once drawn.
- **API surface:** replace the indicative list with §4. `POST /payments`, `/admin/refunds`, `POST /me/invoices`, `/admin/*` prefixes are replaced.
- **ADRs affecting this feature:** drafts A–H once landed, plus ADR-0001, ADR-0005, ADR-0025, ADR-0028, ADR-0046, ADR-0052, ADR-0053, ADR-0055, ADR-0057, ADR-0060, ADR-0063, ADR-0064, ADR-0068, ADR-0069.
- **Binding invariants:**
  - All money is integer minor units; the ledger is append-only and zero-sum per transaction, written with its cause.
  - A balance is a query; `OrderDuePart.amountMinor` is a plan.
  - No external call in a transaction.
  - A notification decides nothing; the status response does, including amount and test flag.
  - A refund after an ambiguous result is never re-sent.
  - Card details never reach our servers; gateway secrets never leave `gateway-account`.
  - Receipts hold no customer name; an issued invoice stays as issued until `retainUntil`.
  - No free text on an append-only row.
  - Settling money never requires a live profile.
  - Live mode is refused until `PAYMENTS_LIVE_ALLOWED`.
- **Seed lines:** as §9.
- **Deviations D1–D7 and gap drawings G-P1–G-P10:** as §10.
- **Also on `centre-administration`:** ADM-4 tasks P2-T1–T3 run here, refined by §2.10. **On `customer-data-gdpr`:** §7.3 is discharged by §7.4 and §2.13. **On `benefit-cards`:** §7.2 is discharged by §2.11, §2.12. **On `reception-calendar`, `check-in`:** the "Přijmout" seams are discharged.
- **Spec tags to resolve:** spec §11 item 1 stands; item 9 points to §17.
- **Notes:** ERD Choices 88–96; the `BillingDocument` row replaced; `Payment` no longer has `orderId`.
