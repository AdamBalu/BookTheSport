# Passes, memberships and vouchers — design (2026-10-31)

Card: `.wiki/features/passes-memberships-vouchers.md`. Effective fidelity: **strict** (card `inherit`, CLAUDE.md `VISUAL_FIDELITY: strict`). ERD: `docs/erd.md` (Approved 2026-10-29), diagrams 2, 4, 5. Designs this one builds on and never redesigns: `2026-10-31-payments-design.md` ("payments §n"), `2026-10-30-customer-booking-design.md` ("booking §n"), `2026-10-30-reception-calendar-design.md` ("calendar §n"), `2026-10-30-check-in-design.md` ("check-in §n"), `2026-10-31-benefit-cards-design.md` ("benefit §n"), `2026-10-31-customer-data-gdpr-design.md` ("GDPR §n"), `2026-10-31-data-migration-design.md` ("migration §n"), `2026-10-31-notifications-design.md` ("notifications §n"), and the pricing design (§6.5 discounts, "pricing §n"). `2026-10-31-credit-design.md` ("credit §n") landed while this was written, and this design was aligned to it before landing: a voucher is a tender like credit, and a live gateway payment reserves by a column. §16 names every shared seam.

**No question needs the owner.** Every call is the architect's and is recorded with its reason (§17). The legal and tax unknowns go to the accountant and the lawyer (§19); they block going live, not building.

## 1. Intent, goals, non-goals

**Intent.** A centre defines a pass, a membership, a gift voucher or a discount code. A customer buys one online or at the desk and uses it at checkout, where it takes whole uses or value off what they owe. Everything left shows in the account and on the customer card. Uses and values are entries, never numbers that get overwritten.

**In scope**
- **PAS-1–3** pass products with several services, validity, online and desk sale, use as a checkout method, remaining uses on the card and in the account.
- **MEM-1, MEM-2** membership products: a period, a customer group, a longer horizon, free hours per period, manual renewal, an e-mail reminder.
- **VOU-1** gift vouchers with a value, sold online and at the desk, printable PDF, redeemed as payment, remaining value kept.
- **VOU-2** discount codes in the pricing engine's reserved stage (pricing §6.5).
- **VOU-3** long random strings, and blocking of repeated failed attempts per account and address.
- **BKG-3** the `pass` and `voucher` values of `Activity.paymentMethods`.
- **CRD-2's passes** credit pays for a pass or a membership, at the desk and online, as credit §8.6 hands over.
- **XC-10** pass and voucher ledger accounts. **XC-26** products archive, sold items keep their terms. **XC-27** the import steps migration §7.7 binds to this card.

**Out of scope (owner card or phase)**
- Automatic renewal with a stored card (MEM-2 follow-up).
- Family members using a pass (PAS-3, P4). The holder is a profile, and a booking already records attendees separately, so P4 adds a check, not a column (§2.2).
- Buying a gift voucher with credit or with another voucher (§17 call 8).
- Reports on passes sold (P8). Accounting exports (P5).
- Discount codes on products, on fees and at the desk (§17 call 12).
- A separate e-mail with the voucher PDF (§17 call 9).
- Automatic posting of expired value to a breakage account (§19 question A6).

## 2. Domain model

### 2.1 Products (`src/products/catalogue/`)
One `Product` table with a `kind` (ERD Choice 8). Kind-specific columns are guarded by a CHECK.

| Column | pass | membership | gift_voucher |
|---|---|---|---|
| `name`, `priceMinor`, `soldOnline`, `soldAtDesk` | yes | yes | yes |
| `vatRateBp` | required, curated list | required, curated list | always 0, no field: VAT follows at redemption (§19.1 A1) |
| `validityMonths` (1, 3, 6, 12) or `validUntilDate`, both null = no limit | optional | never | optional |
| `periodMonths` (1, 12) | never | required | never |
| `grantsGroupId` | never | required, group with `joinRule membership` | never |
| `horizonDays`, `freeTimeActivityId`, `freeMinutesPerPeriod` | never | optional | never |
| `voucherValueMinor` | never | never | required, equal to `priceMinor` |
| `ProductPassItem` rows | at least 1 | none | none |

- **Editing** affects future sales only (XC-26): everything a customer holds copies its terms at sale.
- **Archiving** is the only end of a product. Nothing sold is deleted, and what exists runs its course. A product with no sale is archived too: one path.
- **`minutesPerUse`** is set from the activity's `minMinutes` when the item is saved, per the drawn caption "1 vstup = nejkratší rezervace sportu". It is copied to the allowance at sale, so a later change of the activity touches nothing sold.
- **Non-bookable services.** ERD Choice 8: sauna is an `Activity` with `bookable = false` (the ERD's pending column lands here). It has no resources, is left out of every picker and calendar, and can only be drawn at the desk (§2.2).
- **Voucher values are fixed per product.** The drawn "500–5 000 Kč" range needs two more columns, an amount field at checkout and a server range check; several voucher products give the same choice with the approved columns (D1).

### 2.2 Passes (`src/products/passes/`)
A sold `Pass` has one `PassAllowance` per service: uses granted, minutes per use, value per use, all copied at sale. `PassUse` is the append-only record of uses. **Remaining = `usesGranted` + Σ `PassUse.delta`.**

**What a pass covers (PAS-2).** Pure, in `src/products/passes/pass-coverage.ts`:
- `usesFor(minutes, minutesPerUse) = ceil(minutes / minutesPerUse)`. 60 min at 60 per use draws 1, 90 draws 2.
- A court is covered **whole or not at all**. Coverage is `min(playMinor, totalMinor − settledByOthersMinor)`, where `playMinor` is the booking's current `court_time`, `surcharge` and `discount` lines. **Add-ons are never covered**, as with benefit cards (benefit §2.3).
- **Several courts:** walk them in display order (the order `settledByBooking` allocates in, booking §18.5). Each court takes its uses if enough are left; a court that doesn't fit is skipped and the walk goes on, so a shorter later court can still fit. The rest of the order is the remainder, payable by another method.
- **One pass per order.** A customer with several applicable passes picks one tile. No splitting of one court across passes.

**Usable when** (`passOffers`): holder is the caller or a profile merged into them; not voided; an allowance for the activity; the activity's `paymentMethods` includes `pass`; **valid on the date of play** (consistent with ERD Choice 37); enough uses for at least one court. An expired pass with uses left is not offered, and the account shows it as expired.

**The holder (PAS-3).** In v1 only the holder uses it. P4's family use is a wider `holder` check over `Person`, with no schema change.

**Non-bookable draws.** `POST /reception/passes/:passId/draw` takes one allowance and a count, `PassUse.kind desk_visit`, with the value posted to revenue (§3). Refused for a bookable activity (409 `PASS_USE_NEEDS_BOOKING`): court time goes through a booking. A mistaken draw is undone by the admin's `adjust` with a reason code, audited.

**Value per use.** `valuePerUseMinor = floor(priceMinor / Σ uses)` for every allowance. Mix 8 at 1 800 Kč has 8 uses at 225 Kč each. A use that leaves the whole pass at 0 uses draws what is left on the pass account instead, so a price that does not divide evenly never strands a haléř.

A use is not priced per service: the drawn editor has no such field, and a per-service weight would be a figure nobody can check. If the accountant wants otherwise, this one function changes (§19 A3).

### 2.3 Memberships (`src/products/memberships/`)
**A sale** in one transaction:
1. `Membership` with `startsOn`, `endsOn`, copied `horizonDays` and `freeMinutesPerPeriod`.
2. `CustomerGroupMembership` with `source membership`, `membershipId`, `validFrom = startsOn`, `validUntil = endsOn`. The existing `GROUP_MEMBERSHIP_MANAGED` guard already stops staff from editing it.
3. If it has free time: a `Pass` for that period, `usesGranted = floor(freeMinutes / minMinutes)` of the free-time activity, value 0, valid `startsOn`–`endsOn`, `membershipId` set (ERD Choice 9).

**Dates (centre-local).** `startsOn` = today, or the day after the latest live membership of the same group ends, whichever is later. `endsOn = addMonths(startsOn, periodMonths) − 1 day`, clamped to the month's end. Buying early therefore extends without an overlap, and `pricing_group_membership_no_overlap` holds.

**Group.** `GroupJoinRule` gains `membership`, as pricing §1 reserved. Such a group is granted only by a sale: `GRANT_SOURCES` has no entry, so the desk's grant already refuses. Prices need no change: the engine reads memberships.

**Horizon (MEM-1).** Pure `effectiveLastDate(today, activityHorizonDays, memberships)` in `src/booking/availability/booking-horizon.ts`: the later of `today + activityHorizonDays` and, per membership, `min(today + horizonDays, endsOn)`. It applies to every activity, and only widens. A membership counts only up to its own end, because the date of play is what counts (Choice 37). A guest gets the activity's value.

**Reminder (MEM-2).** `ProductsWorkTask` writes one `membership_expiry` outbox row 7 days before `endsOn`, dedupe `membership_expiry:<id>:<endsOn>`, unless a later membership of the same group exists. Catch-up 3 days, as `StudentStatusExpiryTask`. The source re-checks at send, and honours the existing "Konec studentského statusu a členství" setting. `reminderSentAt` is stamped when the row is written.

**Renewal** is buying the product again. "Prodloužit" appears while the product is on sale. An archived product's membership runs out.

### 2.4 Gift vouchers (`src/products/vouchers/`)
- **A bearer instrument.** Whoever has the code can spend it. `purchaserProfileId` only says who may download the PDF.
- **Balance** is the voucher's ledger account (XC-10); remaining = −Σ entries.
- **The code exists only in the PDF** (ERD Choice 12). The row keeps `codeHash` (sha256 of the normalised code) and `codeLast4`.

**Issuing, so the code is never at rest in a column:**
1. The sale's transaction creates the voucher with `codeHash` null, and posts the money. The voucher exists and has its value, but cannot be redeemed yet.
2. `VoucherIssuer.prepare(voucherId)`, outside the transaction: generates the code (`crypto.randomBytes`, 16 characters of Crockford base32 = 80 bits, printed in groups of 4), renders the PDF, stores it through the document store at a deterministic key, then in one transaction sets `codeHash`, `codeLast4`, `documentId`.
3. A desk sale calls `prepare` straight after commit, so reception can print at once. Online, and after any failure, `ProductsWorkTask` picks up rows with `codeHash` null. A crash between storing and commit means a new code overwrites the same key, and the old code was never valid.

**Redemption.** The code is normalised (upper case, spaces and dashes removed) and hashed, then looked up. A voucher is usable when it is prepared, not voided, not past `validUntil` **on the day of use**, and has value left. A voucher is money, so the day of use counts, not the date of play.

**A redemption is a `Payment` with `Tender.voucher`**, for the reason credit §2.1 gives: parts, allocation, `clientRequestId`, receipt, invoice, `syncPaid`, refund walk and "Moje platby" all exist per `Payment`. `Payment.giftVoucherId` names the voucher; the posting debits its account with kind `voucher_redeem`. A receipt follows with VAT per the lines, "Uhrazeno poukazem", and no mail, as a credit `Payment` (credit §2.4). It isn't money coming in: "Platby dne" lists it as its own method, outside the drawer and "online".

**What it pays:** bookings at checkout, and items in the desk's payment dialog (fees and debts included). Not products in v1 (§17 call 8).

### 2.5 Discount codes (`src/products/discounts/`)
- **`DiscountRule`** is the engine's input: percent or amount, activity or all, `stackable`, typed `conditions` (empty in v1), validity. P4's sibling and repeat-week rules are more rows (XC-25).
- **`DiscountCode`** points at a rule: the string, validity, `maxUses`, `maxUsesPerCustomer`, `version`.
- **Strings are generated, never typed** (VOU-3, the drawing): an optional prefix of up to 8 characters plus 12 random, e.g. `JARO20-7KQ4M2XP9T3H`. The prefix is what lets staff recognise a campaign.
- **Engine.** pricing §6.5 binds the rule: computed on the court-time subtotal, percent half up, amount capped, one negative `discount` line at the court time's VAT rate. A code therefore changes the price and the fingerprint (PRC-7), and it is settled like any other price. `TOTAL_LINE_KINDS` gains `discount`, as do `linesFromQuote`, `reversalOf` and `currentPriceLines`.
- **Several courts.** Percent applies per court. An amount is one sum for the order, passed to each court's quote as what is left of it in display order.
- **Limits.** Validity against today; activity; `count(redemptions) < maxUses`; per customer. One code per order.
- **With a pass:** refused, 409 `DISCOUNT_NOT_WITH_PASS`, at checkout. It would use up the code and save nothing: the pass settles the discounted play at the same use.
- **A use is spent at confirmation.** `DiscountCodeRedemption` is written in the same transaction, and `version` guards the last use. A cancelled booking does not give the use back (§17 call 11).
- **A move keeps the discount.** `OrderLine.discountRuleId` is read back from the current revision, whatever the rule's validity now: a sold item keeps its terms (XC-26). An amount keeps its absolute value, capped by the new court time.

### 2.6 Guessing (VOU-3, `src/products/codes/`)
One field takes both kinds, so one gate does: `CodeGate.resolve(tx, code, actor)`.
- **Blocked:** 10 failures from one profile, or 30 from one address, in 5 minutes block further attempts for 15 minutes from the last failure: 429 `CODE_ATTEMPTS_BLOCKED`, whatever the code. Staff at the desk count by address only.
- **Failed attempts commit on their own.** The request's transaction rolls back when a code is refused, which would erase the very row that counts it. So `CodeAttemptsService.fail` writes through its own `TenantDb.run`. Without this the limit never fires (§15).
- **Every route that takes a code goes through the gate:** `/codes/check`, `/booking/price`, `confirm`, `pay`, the desk's. Otherwise any of them is an unlimited oracle.
- **Answers.** Wrong and unknown read the same (`CODE_NOT_VALID`). A right code that can't be used now says why (`CODE_EXPIRED`, `CODE_USED_UP`, `CODE_NOT_FOR_ACTIVITY`, `VOUCHER_EMPTY`, `VOUCHER_NOT_READY`): whoever has it can already spend it.
- **Row:** `CodeAttempt` holds failures only, `customerProfileId` nullable, `ipHash` = sha256 of centre and address. Pruned after an hour. The ERD's `kind` and `succeeded` go: a failed guess has no kind in a shared field, and a success needs no row.
- **The code never reaches a log:** `@NoBodyLog()` on these routes, with a canary test.

## 3. Ledger postings

Debit positive, every transaction zero-sum, in the cause's transaction (XC-10). `pass` and `gift_voucher` accounts are owner accounts, so they bump `version`. The natural balance is negative: the centre owes. The guard `ledger_credit_not_negative` is widened to both, so **a voucher or a pass account can never go past zero.**

| Cause | Kind | Dr | Cr | Note |
|---|---|---|---|---|
| Pass sold | `order_charge` | order | `pass` | Whole price; charge part, no booking |
| Membership sold | `order_charge` | order | `revenue` | Free-time pass has no account |
| Voucher sold | `voucher_issue` | order | `gift_voucher` | Whole value |
| The money for a sale | `payment` | tender | order | Payments §2.3, unchanged |
| Pass covers a court | `pass_settlement` | `pass` `v`; `revenue` `c − v` if `c > v` | order `c`; `revenue` `v − c` if `v > c` | One transaction **per booking**, `c` = covered, `v` = value of the uses |
| Voucher pays | `voucher_redeem` | `gift_voucher` | order, per part and booking | A `Payment`, `Tender.voucher`, allocated like any payment (T3's `allocation.ts`) |
| Desk draw, non-bookable | `pass_settlement` | `pass` `v` | `revenue` `v` | No order; 0 posts nothing |
| Uses returned | `pass_settlement`, opposite signs | | | Read back from that booking's entries, never recomputed |
| Voucher money refunded | `refund` | order | `gift_voucher`; `customer_credit` if expired | A `Refund` on its `Payment`, through the walk (§5) |
| Void a pass or voucher | `order_adjustment` | `pass` or `gift_voucher` | order | Then a `refund` through `RefundsService` |
| Void a membership | `order_adjustment` | `revenue` | order | Then a `refund` |
| Admin's `adjust` of uses | `pass_settlement` | `pass` or nothing | `revenue` or nothing | Same value rule; only the delta's value |
| Imported voucher, pass with value | `opening_balance` | `migration_equity` | `gift_voucher`, `pass` | §9.5 |

**Why `c` and `v` differ, and why that is right.** A booking's charge is revenue at its own price (`order_charge`, payments §2.3). A pass paid for the use in advance at another price. The difference goes to revenue, so **what the centre earned from a pass-covered booking is the use's value, not the court's price**, and the order reads settled in full. ERD: "`valuePerUseMinor` pins the `pass_settlement` amount". `IS_SETTLEMENT` in `balances.ts` already lists both kinds, so every reader of `settled`, `outstanding` and debt works unchanged.

**Worked examples.** Pass Mix 8, 1 800 Kč, 8 uses at 225 Kč. Figures in Kč.

| # | Event | Entries | Balances after |
|---|---|---|---|
| E1 | Mix 8 sold for cash | `order_charge` order +1 800, pass −1 800; `payment` cash +1 800, order −1 800 | order 0, pass −1 800, cash +1 800 |
| E2 | Squash 60 min, 370, by pass | `order_charge` order +370, revenue −370; `pass_settlement` pass +225, revenue +145, order −370 | order 0, pass −1 575, revenue −225, settled 370, `confirmed_paid`, 1 use drawn |
| E3 | Squash off-peak 60 min, 200 | `order_charge` order +200, revenue −200; `pass_settlement` pass +225, order −200, revenue −25 | order 0, revenue −225 |
| E4 | Squash 90 min, 555 (card line "draws 2") | `pass_settlement` pass +450, revenue +105, order −555 | 2 uses drawn |
| E5 | Two courts 60 min, 370 each, **1 use left** | Court 1 covered; court 2 stays | Order owes 370 on court 2's share, by card or at the desk |
| E6 | Squash 370 + add-on 50, by pass, card for the rest | `pass_settlement` −370 on order; `payment` gateway +50, order −50 | order 0; add-on paid by card |
| E7 | E2 cancelled in the free window | Reverse: pass −225, revenue −145, order +370. `bookingCancelled`: `W = 370`, revenue +370, order −370 | order 0, revenue 0, pass back to −1 800 less other draws, use returned |
| E8 | E2 cancelled at 50 %, fee 185 | No reversal, uses stay. `R = 0`, `W = 0`, `D = 0`. A fee line, no fee part | order 0, revenue −225. Copy says "Vstup se nevrací" |
| E9 | E6 cancelled at 25 %, `T = 420`, fee 105 | Uses stay. `R = 420 − max(105, 370) = 50` to the refund target. `W = 420 − 370 = 50` | order 0: `420 − 420 + 50 − 50`. Card money back; revenue −225 |
| E10 | Voucher 1 000 sold | `voucher_issue` order +1 000, voucher −1 000; `payment` | voucher −1 000 |
| E11 | Booking 400 by voucher (card line 600 left) | `voucher_redeem` voucher +400, order −400; a `Payment` and its receipt | voucher −600, `confirmed_paid` |
| E12 | Booking 370, voucher with 200 left, card for the rest | `voucher_redeem` voucher +200, order −200; `payment` gateway +170, order −170 | voucher 0 |
| E13 | E11 cancelled free | `refund` order +400, voucher −400, a `Refund` and a credit note. `W = 400` | voucher −1 000 again, revenue 0 |
| E14 | E11 cancelled at 25 %, fee 100 | `refund` order +300, voucher −300. `R = 300`, `W = 400 − 100 = 300`, `D = 0` | voucher −900, revenue −100 = the fee |
| E15 | Membership 4 800 with free hours | `order_charge` order +4 800, revenue −4 800; `payment` | free-time pass, no account |
| E16 | Free-time use, 370 | `pass_settlement` revenue +370, order −370 (`v = 0`) | order 0. Revenue from this booking 0: the membership earned it |
| E17 | Mix 8 voided after one 225 use | `order_adjustment` pass +1 575, order −1 575; `refund` order +1 575, cash −1 575 | pass 0, order 0, revenue −225. Remaining uses set to 0 by an `adjustment` use |
| E18 | Pass 100 Kč with 3 uses | Value 33,33; the third draw takes 33,34 (what is left) | pass 0 exactly |

## 4. Interaction order

### 4.1 At checkout (`CheckoutTendersService`, `src/booking/bookings/checkout-tenders.service.ts`)
A fixed order, pure in `tender-allocation.ts`, agreed with the credit card (§16):

| Step | What | Changes |
|---|---|---|
| 1 | **Discount code** | The price (a line, the fingerprint) |
| 2 | **Covering method: a pass or benefit cards, never both** | Specific courts' play |
| 3 | **Voucher** | Up to what it has available, of what is left |
| 4 | **Credit** [credit §2.4] | Up to what it may draw, of what is left |
| 5 | **Remainder** | `gateway`, `pay_later`, credit's `credit` when its draw covers it, or `none` when steps 2–3 leave nothing |

- **Voucher before credit:** a voucher expires and can't be paid out; credit is the more durable money.
- **Pass or cards.** Benefit cards settle at check-in with their own remainder rule (benefit §2.2). Mixing the two on an order would need a coverage walk over two rules for a rare case. BKG-3's "part MultiSport and part credit" still works: cards at step 2, credit at step 4. So does cards plus a voucher: the voucher takes the add-ons or the remainder, and `settledByOthersMinor` caps coverage at check-in.
- **`RemainderMethodEnum` gains `NONE`** beside credit's `CREDIT`, the only method when a pass or a voucher leaves nothing. A prepay-only customer whose pass covers everything can finish. `withTenders(options, remainderMinor)` replaces `withCards` and keeps its rule for cards. **Credit's "remainder after cards" (credit §2.4) reads the remainder after steps 2 and 3.**
- **The hold** (409 `ONLINE_PAYMENT_UNAVAILABLE` today) also opens when the caller has a pass offer, or the activity takes vouchers: a voucher can't be known at hold time.

**`confirm` (nothing left for the gateway), one transaction:** the existing checks; `CodeGate` for the two codes; re-quote with the discount, fingerprint compared; tenders recomputed and compared with `expectedRemainderMinor` (409 `TENDERS_CHANGED [remainderMinor]`); `freeze`; `bookingConfirmed`; redemption row; `apply`; `syncPaid`.

**`pay` (a remainder for the gateway):** prepare validates the same and writes the plan into `Payment.checkoutSnapshot`: `{ cards, pass: { passId, courts: [{ bookingId, uses }] }, voucher: { voucherId, amountMinor }, discountCodeId }`. **Ids and amounts, never the code.** `Payment.amountMinor` is what the gateway takes. **Nothing is posted until the money arrives**, so "an expired hold posts nothing" (payments §2.3) stays true.

**A live gateway payment reserves by columns, as credit does (credit §2.4, Choice 100):** `reservedVoucherId`, `reservedVoucherMinor`, `reservedAllowanceId`, `reservedUses`. What a voucher has available is its balance less the live reservations on it; what an allowance has available is remaining uses less the same. "Live" is credit's: `created` or `pending`, younger than reconcile's 8 days. **A reservation has no release path because it needs none:** when the payment stops being live it stops counting, whichever exit it took. Another order, another tab or another holder of the voucher code simply sees less, before any money moves.

**On `PAID`** `BookingPaymentService.confirmPaid` applies the plan in its transaction, at the named point after `order_charge` and before the gateway's posting: the pass settlements, the voucher `Payment`, then credit's draw, then the gateway's posting. Each is re-read under `version` and lock.
- **A shortfall** can then only come from a restore or a mistaken direct write. `confirmPaid` answers `too_late`, and the whole gateway amount goes back under the existing rule (payments §2.5), as credit §2.4. Nothing is half-confirmed.
- **Late money:** nothing is drawn, since the draw happens only on confirmation.
- **A discount** has no reservation: the customer paid the price shown (PRC-7). The redemption row is written with no limit check, so in-flight gateway payments can overrun `maxUses` by at most their number. A reservation here would guard something no centre would notice.

### 4.2 At the desk
- **Selling** from the customer card (CUS-3): `POST /reception/product-sales`, one transaction. Order, line and due part; holding issued and charge posted; money recorded through the desk service, in cash, terminal or credit for a pass or a membership. **A sale is paid on the spot:** no unpaid product exists (§17 call 7).
- **Using a pass.** `TakePaymentDialog` shows a tile when an unsettled booking in it has an applicable pass, from `GET /reception/bookings/:id/pass-options`. Tapping calls `POST /reception/bookings/:id/pass`, and the dialog's items refresh: what is covered drops out. The panel shows "Permanentka · 2 vstupy" with "Vrátit vstupy" until the booking has ended.
- **Using a voucher.** One code field in the dialog; `RecordPaymentsDto.tenders` gains `{ tender: 'voucher', code, amountMinor }` (at most 1, up to what is available, `tenderedMinor` refused). One more tile from the list `TakePaymentDialog` builds (credit §8.1).
- **No online rule applies at the desk** (ADR-0064). An anonymised profile cannot use a pass: the pass has no one to hold it (`LIVE_PROFILE` on pass routes), while a voucher in the dialog needs no person, as payments §2.11.
- **A benefit use on the booking** refuses a pass (409 `PASS_NOT_APPLICABLE`); a pass on the booking makes `minutesToAdd` refuse a card, because money is settled on it (benefit §2.5 already).

### 4.3 At check-in (CHK-0, CHK-2)
- **Nothing new is checked at the desk, on purpose.** A pass was validated and drawn at confirmation, so a covered booking is `confirmed_paid` and needs no desk action. Reception doesn't re-verify anything, and `when_needed` skips it (success criterion 1.3).
- A remainder left for the desk is the existing `unpaid` reason, with "Přijmout".
- Validity is not re-read at check-in: a pass that expires between booking and play was valid on the date of play by construction, and validity can't change later (XC-26).
- `completeIfDone` runs through `syncPaid` as for every settlement.
- `CheckInViewDto`, `ReceptionBookingDto`, `BookingHoverDto`, `MyBookingDto` gain `passUse: { passName, uses } | null`, and the last gains `voucherMinor`. The calendar block stays neutral: paid needs no attention (CAL-7).

## 5. Cancellation, no-show, move

`CancellationService.preview` and `staff-fee-preview` read `refundMinor = max(0, settled − fee)` today. A use is whole, so this changes in one pure function, `endedTenders` (`src/booking/cancellation/ended-tenders.ts`). `S` settled, `F` fee, `P` pass-settled:

```
kept         = F > 0 ? P : 0                  // any fee keeps the uses
refundTotal  = max(0, S − max(F, kept))
passReturned = F > 0 ? 0 : P
walkRefund   = refundTotal − passReturned     // the walk of payments §2.7
```

- **The uses rule.** Fee 0: uses come back. Any fee above 0: uses stay drawn, and they meet the fee first. A fraction of a use doesn't exist, and a fee on top of a returned use would turn a prepaid customer into a debtor blocked from booking (BKG-13). The preview says so before the customer confirms (§13.3).
- **Voucher money is in the walk, like credit (credit §8.1).** `refund-split`'s exhaustive switch gains a row: tender `voucher`, `accepted`, staff and customer, Dr order / Cr `gift_voucher`, whatever the refund target says: voucher money never leaves as cash. The walk is newest first and a voucher posts first, so a card gets its money back first and the fee stays on the voucher. **If the voucher has passed `validUntil`,** the row goes to `customer_credit` instead: money never returns to something that can't spend it. An anonymised profile then can't take it: the existing `canRefund` refusal.
- **Order in `cancelCore`:** guarded end → `ProductsTenders.returnOnEnd` (pass reversals, `PassUse return`) → `refund` for `walkRefund` → fee → `bookingCancelled`, which reads settled after all of it. The write-down formula is unchanged, because it reads the entries: `W = T − (S' − R)`, checked in E7–E9, E13, E14.
- **`RefundsService` never sees pass money:** a pass has no `Payment`, so the walk finds none.
- **Fee and strike** stay as they are. The preview gains `passUsesReturned`, `passUsesKept`; `refundSplit` gains `voucherMinor`.
- **No-show:** `bookingNoShow` follows the same function. The usual 100 % fee keeps the uses.
- **Revenue:** after a kept use it is `v`, not `F`, the one case where payments §2.3's "revenue kept = F" doesn't hold. Tests pin this rather than the formula's old claim (§14).

**Move (BKG-8), `BookingMoveService`:** after `bookingMoved` (delta posted), `ProductsTenders.reapply`: reverse this booking's pass settlement and draw again at the new length, date and price. Any cause counts: a new price at the same length still needs a new `c`.
- Fits → still covered, status unchanged.
- Doesn't fit (too few uses, not valid on the new date) → uses returned, the play is outstanding, `syncPaid` reopens it. `MovePreviewDto` gains `passAfterMove: { uses } | null`, so reception sees it before confirming.
- A voucher `Payment` stays as money: the delta is settled like any other (calendar §2.4).

## 6. Schema delta and ERD delta

### 6.1 Prisma
All models: `centreId`, composite tenant FKs (Restrict), `@@unique([centreId, id])`, the audit block. `updatedBy` only on `Product`, `DiscountRule` and `DiscountCode`, which only staff edit: a holding carries none, so erasure has nothing to clear on it (as `BookingEvent`, payments T0).

```prisma
model Product { kind ProductKind; status ProductStatus @default(active); name String; priceMinor Int; vatRateBp Int; validityMonths Int?; validUntilDate DateTime? @db.Date; periodMonths Int?; grantsGroupId String?; horizonDays Int?; freeTimeActivityId String?; freeMinutesPerPeriod Int?; voucherValueMinor Int?; soldOnline Boolean @default(true); soldAtDesk Boolean @default(true) @@index([centreId, kind, status]) @@map("product") }
model ProductPassItem { id Int @id @default(autoincrement()); productId String; activityId String; uses Int; minutesPerUse Int @@unique([centreId, productId, activityId]) @@map("product_pass_item") }
model Pass { productId String; holderProfileId String; orderLineId Int?; membershipId String?; validFrom DateTime @db.Date; validUntil DateTime? @db.Date; voidedAt DateTime? @db.Timestamptz(3) @@unique([centreId, orderLineId]) @@index([centreId, holderProfileId]) @@map("product_pass") }
model PassAllowance { id Int @id @default(autoincrement()); passId String; activityId String; usesGranted Int; minutesPerUse Int; valuePerUseMinor Int; version Int @default(0) @@unique([centreId, passId, activityId]) @@map("product_pass_allowance") }
model PassUse { id BigInt @id @default(autoincrement()); allowanceId Int; bookingId String?; actorStaffId String?; actorKind ActorKind; kind PassUseKind; delta Int; reason PassAdjustReason? @@index([centreId, allowanceId]) @@index([centreId, bookingId]) @@map("product_pass_use") }
model Membership { productId String; customerProfileId String; orderLineId Int?; startsOn DateTime @db.Date; endsOn DateTime @db.Date; horizonDays Int?; freeMinutesPerPeriod Int?; reminderSentAt DateTime? @db.Timestamptz(3); voidedAt DateTime? @db.Timestamptz(3) @@unique([centreId, orderLineId]) @@index([centreId, customerProfileId]) @@index([centreId, endsOn]) @@map("product_membership") }
model GiftVoucher { productId String; orderLineId Int?; purchaserProfileId String?; documentId String?; codeHash String?; codeLast4 String?; faceValueMinor Int; currency Currency; validUntil DateTime? @db.Date; voidedAt DateTime? @db.Timestamptz(3) @@unique([centreId, orderLineId]) @@map("product_gift_voucher") }
model DiscountRule { activityId String?; kind DiscountKind; value Int; stackable Boolean @default(false); conditions Json @default("{}"); validFrom DateTime? @db.Date; validTo DateTime? @db.Date; archivedAt DateTime? @db.Timestamptz(3) @@map("pricing_discount_rule") }
model DiscountCode { discountRuleId String; code String @db.Citext; validFrom DateTime? @db.Date; validTo DateTime? @db.Date; maxUses Int?; maxUsesPerCustomer Int?; version Int @default(0); archivedAt DateTime? @db.Timestamptz(3) @@unique([centreId, code]) @@map("product_discount_code") }
model DiscountCodeRedemption { id Int @id @default(autoincrement()); discountCodeId String; orderId String; customerProfileId String @@unique([centreId, discountCodeId, orderId]) @@index([centreId, discountCodeId, customerProfileId]) @@map("product_discount_code_redemption") }
model CodeAttempt { id BigInt @id @default(autoincrement()); customerProfileId String?; ipHash String @@index([centreId, customerProfileId, createdAt]) @@index([centreId, ipHash, createdAt]) @@map("product_code_attempt") }
// Existing models:
// LedgerAccount: passId String?; giftVoucherId String?
// Payment: giftVoucherId String?; reservedVoucherId String?; reservedVoucherMinor Int @default(0); reservedAllowanceId Int?; reservedUses Int @default(0)
// OrderLine: productId String?; discountRuleId String?
// CustomerGroupMembership: membershipId String?
// Activity: bookable Boolean @default(true)
```

`Pass.orderLineId`, `Membership.orderLineId`, `GiftVoucher.orderLineId` are unique: **that is what makes a fulfilment exactly-once** (§8.2).

### 6.2 Migrations (generated; hand-SQL per ADR-0010)
`*_products`, timestamp hand-set after the latest on main.
- **RLS:** `app_enable_tenant_rls` on all 11 new tables; `tenancy-invariants` asserts it.
- **Grants:** `bts_app` no UPDATE or DELETE on `product_pass_use`, `product_discount_code_redemption`; no DELETE on `product`, `product_pass`, `product_pass_allowance`, `product_membership`, `product_gift_voucher`, `product_discount_code`, `pricing_discount_rule`. Column grants on `product_gift_voucher`: only `purchaser_profile_id`, `document_id`, `code_hash`, `code_last4`, `voided_at`, `updated_at`. `bts_platform` keeps all of them, for the restore (payments §2.1).
- **`ledger_account_owner`** dropped and re-added: `pass` names `pass_id` only, `gift_voucher` names `gift_voucher_id` only, and every other branch requires both null.
- **Partial uniques:** `ledger_account_one_pass (centre_id, pass_id) WHERE kind = 'pass'`, `ledger_account_one_voucher`; `product_gift_voucher_code (centre_id, code_hash) WHERE code_hash IS NOT NULL`.
- **Triggers:**
  - `ledger_credit_not_negative_guard` by `CREATE OR REPLACE`: kinds `customer_credit`, `gift_voucher`, `pass`, with the message naming the kind.
  - `product_pass_allowance_not_overdrawn`: deferred constraint on `product_pass_use`: `uses_granted + Σ delta ≥ 0`.
  - `product_gift_voucher_code_once`: `code_hash` may go from null to a value once, never change.
- **CHECKs:** §2.1's table per kind; `price_minor > 0`; `voucher_value_minor = price_minor`; `period_months IN (1, 12)`; `validity_months IN (1, 3, 6, 12)`; not both validity kinds; `tender = 'voucher'` ⇔ `gift_voucher_id` set; reservations only with `tender = 'gateway'`, each pair set together; `uses > 0`; `minutes_per_use > 0`; `value >= 0`, percent `value ≤ 10000`; `delta <> 0`; `length(code) ≥ 12` is **not** a CHECK, since imported codes may be short (service rule, §9.5).
- **Enums:** `group_join_rule` + `membership`; `tender` + `voucher`; new `product_kind`, `product_status`, `pass_use_kind`, `pass_adjust_reason`, `discount_kind`.
- **Backfill:** `catalogue_activity.payment_methods` gains `pass` and `voucher` on every row, and the default becomes `{gateway,pass,voucher}`. A pass only appears where a product names the activity, and a voucher needs a code, so nothing appears by itself; the switch exists to turn one off (BKG-3).
- **Risk:** additive. No live centre exists (spec §9). Dev databases are reseeded.

**Not in `SOFT_DELETE_MODELS`:** none of them. A held item has no delete; a product archives.

### 6.3 ERD delta (`api-dev` lands it with the schema; line 3 untouched)
Diagram 5, replacing the entities named and removing `CodeAttempt.kind`, `.succeeded`:
```mermaid
erDiagram
  Product ||--o{ ProductPassItem : includes
  Product ||--o{ Pass : "is sold as"
  Pass ||--|{ PassAllowance : grants
  PassAllowance ||--o{ PassUse : "is drawn by"
  Product ||--o{ Membership : "is sold as"
  Membership |o--o{ Pass : "issues free hours as"
  Membership |o--o{ CustomerGroupMembership : grants
  Product ||--o{ GiftVoucher : "is sold as"
  DiscountRule ||--o{ DiscountCode : "is offered by"
  DiscountCode ||--o{ DiscountCodeRedemption : "is redeemed by"
  Pass |o--o| LedgerAccount : "holds value in"
  GiftVoucher |o--o| LedgerAccount : "holds value in"

  Product { uuid id PK
    uuid centreId FK
    uuid grantsGroupId FK "membership only"
    uuid freeTimeActivityId FK "membership only"
    ProductKind kind
    ProductStatus status
    string name
    int priceMinor
    int vatRateBp
    int validityMonths "1, 3, 6, 12; nullable"
    date validUntilDate "nullable; not with validityMonths"
    int periodMonths "membership: 1 or 12"
    int horizonDays "membership, nullable"
    int freeMinutesPerPeriod "membership, nullable"
    int voucherValueMinor "gift voucher; equals priceMinor"
    bool soldOnline
    bool soldAtDesk }
  Pass { uuid id PK
    uuid centreId FK
    uuid productId FK
    uuid holderProfileId FK
    int orderLineId FK "nullable, UK; null when issued by membership or imported"
    uuid membershipId FK "nullable"
    date validFrom
    date validUntil "nullable"
    timestamptz voidedAt }
  PassUse { bigint id PK
    uuid centreId FK
    int allowanceId FK
    uuid bookingId FK "nullable"
    uuid actorStaffId FK "nullable"
    PassUseKind kind
    int delta "minus n use, plus n return"
    ActorKind actorKind
    PassAdjustReason reason "adjustment only" }
  Membership { uuid id PK
    uuid centreId FK
    uuid productId FK
    uuid customerProfileId FK
    int orderLineId FK "nullable, UK; null = imported"
    date startsOn
    date endsOn
    int horizonDays "copied"
    int freeMinutesPerPeriod "copied"
    timestamptz reminderSentAt
    timestamptz voidedAt }
  GiftVoucher { uuid id PK
    uuid centreId FK
    uuid productId FK
    int orderLineId FK "nullable, UK; null = imported"
    uuid purchaserProfileId FK "nullable = imported or erased"
    uuid documentId FK "PDF, nullable until prepared or imported"
    string codeHash "UK when set; sha256; null until prepared"
    string codeLast4 "null until prepared"
    int faceValueMinor
    Currency currency
    date validUntil "nullable"
    timestamptz voidedAt }
  DiscountCode { uuid id PK
    uuid centreId FK
    uuid discountRuleId FK
    string code "UK per centre, citext; generated"
    date validFrom
    date validTo
    int maxUses "nullable"
    int maxUsesPerCustomer "nullable"
    int version
    timestamptz archivedAt }
  CodeAttempt { bigint id PK
    uuid centreId FK
    uuid customerProfileId FK "nullable; failures only"
    string ipHash }
```
Diagram 4: `Payment` gains `uuid giftVoucherId FK "voucher tender only"`, `uuid reservedVoucherId FK "gateway only; counted while live"`, `int reservedVoucherMinor`, `int reservedAllowanceId FK`, `int reservedUses`. `Payment` entity row: "…gateway, cash, terminal, credit drawn, or a voucher redeemed…", and a live gateway payment reserves credit, voucher value and uses by columns. Other diagrams: `LedgerAccount.giftVoucherId`, `.passId` and `OrderLine.productId`, `.discountRuleId`, `CustomerGroupMembership.membershipId`, `DiscountRule.activityId`, `Activity.bookable` lose "pending". `PassAllowance`, `ProductPassItem`, `DiscountCodeRedemption` as approved.

**Entities rows (replace):**
- `Product` | `product` | "A sellable product: pass, membership or gift voucher, with kind-specific columns guarded by CHECK constraints. Edits affect future sales only. Archived, never deleted." | PAS-1, MEM-1, VOU-1, XC-26
- `Pass` | `product_pass` | "A sold (or membership-issued) pass with its own validity copied at sale; voidable with a refund. One per order line." | PAS-1–3, MEM-1, XC-26
- `PassAllowance`: add "Remaining = granted + Σ PassUse.delta, never below 0 (trigger)."
- `PassUse` | `product_pass_use` | "Append-only usage record with a `kind`: −n for a booking (ceil(length / minutesPerUse)), +n when returned, a desk visit to a non-bookable service, an admin's adjustment with a reason code, and one `opening_balance` for uses spent in the source system." | PAS-2, XC-10, PLT-4
- `Membership`: add "voidable with a refund; one per order line".
- `GiftVoucher` | `product_gift_voucher` | "A bearer voucher with its face value. Its balance is its ledger account, so a partial redemption keeps the rest. The code is generated when the PDF is rendered and stored only as a hash; until then it cannot be redeemed. The purchaser link is cleared on erasure; the voucher stays valid." | VOU-1, VOU-3, XC-10
- `DiscountCode`: replace "A code (unique per centre, case-insensitive)" with "A generated code (optional prefix plus 12 random characters; imported ones as they were; unique per centre, case-insensitive)".
- `CodeAttempt` | `product_code_attempt` | "A failed voucher or code attempt, per profile and address hash, written in its own transaction. Blocks guessing for a time. Pruned after an hour." | VOU-3
- `LedgerAccount`: "… gift voucher, pass …" unchanged; note "`pass` and `gift_voucher` accounts never go past zero".

**Enums:** `ProductStatus`: `active`, `archived` (`draft` dropped, nothing uses it). `PassUseKind` + `desk_visit`. New `PassAdjustReason`: `recording_error`, `goodwill`, `other`. `CodeAttemptKind` removed. `GroupJoinRule` + `membership`. `Tender` + `voucher`.

**Choices (renumber at landing; ERD last on main is 97, and credit's take 98–102):**
- **Redeeming a voucher is a `Payment` with `Tender.voucher`.** Alternative: a bare `voucher_redeem` transaction. Why: Choice 98's reasons; and a receipt at redemption is the safe default for VAT (§19.1 A1).
- **A live gateway payment reserves voucher value and uses by columns.** Alternative: no reservation, and a whole refund on a shortfall. Why: Choice 100's reasons; refusing after the money moved is the worst moment.
- **`PassUse.actorStaffId`, not `actorAccountId`.** Why: as Choice 95, no erasure step on an append-only table.
- **A voucher's code is born with its PDF.** Alternative: generate in the sale's transaction and hold it in a column until rendered. Why: Choice 12 keeps; the code is never at rest in a column, and a rendering failure has nothing to clean up.
- **`validityMonths` or `validUntilDate`, replacing `validityDays`.** Why: the drawn dropdown is in months and "do data"; a sum of days cannot state "6 months from the sale".
- **`CodeAttempt` holds failures, no `kind`.** Why: one field takes both kinds.
- **Sale lines are `product` lines outside `TOTAL_LINE_KINDS`, and `discount` is inside.** Why: a booking's total is its own lines; a product line has no booking.
- **`bookable` lands now, as approved.**

**Notes for implementation:** "Other hand-SQL" gains §6.2's list.

## 7. API contract

**Access:** explicit on every route; `Cache-Control: no-store` on holdings; no `{ support: true }` for now. Module `src/products/` (`PRODUCTS_TAG`, `DISCOUNT_CODES_TAG`, `HOLDINGS_TAG`), sale routes in `src/payments/products/` (§8.3).

| Verb + route | Access | Body / query | Response |
|---|---|---|---|
| `GET /products` | centre_admin | `kind`, `includeArchived?` | 200 `ProductDto[]` |
| `POST /products` | centre_admin | `CreateProductDto` | 201 `ProductDto` |
| `PATCH /products/:id` | centre_admin | one field (autosave) | 200 `ProductDto` |
| `PUT /products/:id/items` | centre_admin | `{ items: { activityId, uses }[] }` | 200 `ProductDto` |
| `POST /products/:id/archive`, `/restore` | centre_admin | — | 200 `ProductDto` |
| `GET /discount-codes` | centre_admin | `includeArchived?` | 200 `DiscountCodeDto[]` |
| `POST /discount-codes` | centre_admin | `CreateDiscountCodeDto` | 201 `DiscountCodeDto` |
| `PATCH /discount-codes/:id` | centre_admin | `validTo?`, `maxUses?` | 200 |
| `POST /discount-codes/:id/archive` | centre_admin | — | 200 |
| `GET /me/products` | signedIn | — | 200 `ShopProductDto[]` |
| `GET /me/holdings` | signedIn | — | 200 `HoldingsDto` |
| `GET /me/vouchers/:id/pdf` | signedIn, manual tx | own purchase | 200 `application/pdf`; 409 `VOUCHER_NOT_READY` |
| `POST /me/product-orders` | signedIn, manual tx | `{ productId, channel, acceptTermsVersion, credit?: { expectedMinor } }` | 201 `ProductOrderStartDto` |
| `POST /codes/check` | signedIn, manual tx, `@NoBodyLog` | `{ code, activityId }` | 200 `CodeCheckDto`; 429 |
| `GET /reception/products` | reception | — | 200 `ShopProductDto[]` (`soldAtDesk`) |
| `POST /reception/product-sales` | reception | `RecordProductSaleDto` | 201 `ProductSaleDto` |
| `GET /reception/customers/:customerId/holdings` | reception | — | 200 `HoldingsDto` |
| `GET /reception/vouchers/:id/pdf` | reception, manual tx | — | 200 `application/pdf` |
| `POST /reception/codes/check` | reception, manual tx, `@NoBodyLog` | `{ code }` | 200 `CodeCheckDto`; 429 |
| `GET /reception/bookings/:id/pass-options` | reception | — | 200 `PassOfferDto[]` |
| `POST /reception/bookings/:id/pass` | reception | `{ passId, expectedUses }` | 200 `ReceptionBookingDto` |
| `DELETE /reception/bookings/:id/pass` | reception | — | 200 `ReceptionBookingDto` |
| `POST /reception/passes/:id/draw` | reception | `{ allowanceId, uses, clientRequestId }` | 200 `HoldingPassDto` |
| `POST /reception/passes/:id/adjust` | centre_admin | `{ allowanceId, delta, reason, clientRequestId }` | 200 `HoldingPassDto` |
| `POST /reception/passes/:id/void` | reception + `assertMayRefund` | `VoidHoldingDto` | 200 `RefundDto[]` |
| `POST /reception/vouchers/:id/void` | reception + `assertMayRefund` | `VoidHoldingDto` | 200 `RefundDto[]` |
| `POST /reception/memberships/:id/void` | reception + `assertMayRefund` | `VoidHoldingDto` with `amountMinor` | 200 `RefundDto[]` |

**Changed routes:**
- `POST /booking/price`: body gains `discountCode?`, `voucherCode?`, `passId?`, signed in only (a guest's request with them is 401); `@NoBodyLog`. `BookingPriceDto` gains `discount: { label, amountMinor } | null`, `pass: PassCoverageDto | null`, `voucher: { last4, availableMinor, amountMinor, remainingAfterMinor } | null`, `remainderMinor`. `checkout` gains `passOffers: PassOfferDto[]`, `voucherAccepted: boolean`.
- `ConfirmOrderDto` and so `PayOrderDto` gain `discountCode?`, `voucherCode?`, `pass?: { passId, expectedUses }`, `expectedRemainderMinor?` (required when any of the three is present). `@NoBodyLog` on both.
- `RemainderMethodEnum` gains `NONE`.
- `RecordPaymentsDto.tenders`: `tender` gains `voucher`, with `code`; 1–4 tenders with credit's. `DeskPaymentPreviewDto` answers its `amountMinor`. `DailyPaymentsDto.byMethod.method` gains `voucher`, outside `drawer` and "online". `Refund.tender` may be `voucher`.
- `ActivityDto.paymentMethods`: `pass`, `voucher` writable; `ActivityDto.bookable`. `CustomerGroupDto.joinRule` + `membership`.
- `CancellationPreviewDto`, `NoShowPreviewDto`, `StaffCancelPreviewDto` gain `passUsesReturned`, `passUsesKept`; `refundSplit.voucherMinor`; `MovePreviewDto.passAfterMove`.
- `ReceptionBookingDto`, `BookingHoverDto`, `MyBookingDto`, `MyBookingSummaryDto`, `CheckInViewDto` gain `passUse`; `MyBookingDto.voucherMinor`.
- `ErasureBlockerEnum` + `PASS`; the admin's erasure body gains `acceptPass?`.
- `Activity` list on public routes filters `bookable`.

**DTOs** (whitelisted; every money and use figure from the server):
- **`CreateProductDto`** `{ kind, name (1–80), priceMinor: int > 0, vatRateBp, soldOnline, soldAtDesk }` plus per kind: pass `{ items (1–10), validityMonths | validUntilDate | none }`; membership `{ periodMonths, grantsGroupId, horizonDays?, freeTimeActivityId?, freeMinutesPerPeriod? }`; voucher `{ validityMonths | validUntilDate | none }`, where `voucherValueMinor` is `priceMinor`. A wrong combination 400 `PRODUCT_INVALID`.
- **`ProductDto`** the above with `id`, `status`, `soldCount`, `voucherValueMinor`, `items: { activityId, activityName, uses, minutesPerUse }[]`.
- **`ShopProductDto`** `{ id, kind, name, priceMinor, validityMonths, validUntilDate, periodMonths, summary facts: items[], grantsGroupName, horizonDays, freeMinutes, voucherValueMinor, renewsMembershipId: string | null, startsOnIfBought, endsOnIfBought }`, with `null` dates for non-memberships.
- **`HoldingsDto`** `{ passes: HoldingPassDto[], memberships: HoldingMembershipDto[], vouchers: HoldingVoucherDto[] }`, usable first, then the last 12 months' ended ones.
- **`HoldingPassDto`** `{ id, name, validFrom, validUntil, state: 'usable' | 'expired' | 'used_up' | 'void', fromMembership: boolean, allowances: { id, activityId, activityName, bookable, usesGranted, remaining, minutesPerUse }[] }`.
- **`HoldingMembershipDto`** `{ id, name, periodMonths, startsOn, endsOn, state: 'active' | 'upcoming' | 'ended' | 'void', groupName, horizonDays, freeMinutes, renewProductId: string | null }`.
- **`HoldingVoucherDto`** `{ id, name, last4, faceValueMinor, remainingMinor, validUntil, state: 'preparing' | 'usable' | 'expired' | 'used_up' | 'void' }`. **Never a code or a hash.**
- **`CreateDiscountCodeDto`** `{ prefix?: /^[A-Z0-9]{1,8}$/, kind, value, activityId?, validFrom?, validTo?, maxUses?, maxUsesPerCustomer? }`. Percent value in basis points, 1–10000.
- **`DiscountCodeDto`** `{ id, code, kind, value, activityId, activityName, validFrom, validTo, maxUses, usedCount, maxUsesPerCustomer, archivedAt }`.
- **`CodeCheckDto`** `{ kind: 'discount' | 'voucher' | null, reason: 'not_valid' | 'expired' | 'used_up' | 'not_for_activity' | 'empty' | 'not_ready' | null }`, plus for a voucher at the desk `{ last4, remainingMinor, validUntil }`. Amounts for a checkout come from `/booking/price`.
- **`PassOfferDto`** `{ passId, name, validUntil, usesGranted, remaining, usesNeeded, coveredMinor, remainderMinor, courts: { bookingId | resourceId, uses, coveredMinor }[] }`.
- **`ProductOrderStartDto`** `{ paymentId, redirectUrl: string | null, fulfilled: boolean }`: credit covering the whole price needs no gateway, and answers `redirectUrl` null, `fulfilled` true.
- **`RecordProductSaleDto`** `{ clientRequestId: uuid, customerId, productId, tenders: { tender: 'cash' | 'card_terminal' | 'credit', amountMinor, tenderedMinor? }[] (1–3) }`; `credit` refused for a voucher product. `Σ tenders` = price or 400 `PAYMENT_AMOUNT_MISMATCH`.
- **`ProductSaleDto`** `{ orderId, payments: RecordedPaymentsDto, pass: HoldingPassDto | null, membership: HoldingMembershipDto | null, voucher: HoldingVoucherDto | null }`.
- **`VoidHoldingDto`** `{ clientRequestId: uuid, target: RefundTargetEnum, reason: staff codes, note?, amountMinor?: only for a membership, 1..refundable }`.

**New `ErrorCode` values:** `PRODUCT_INVALID`, `PRODUCT_NOT_ON_SALE`, `PASS_NOT_APPLICABLE`, `PASS_USE_NEEDS_BOOKING`, `DISCOUNT_NOT_WITH_PASS`, `TENDERS_CHANGED`, `CODE_NOT_VALID`, `CODE_EXPIRED`, `CODE_USED_UP`, `CODE_NOT_FOR_ACTIVITY`, `CODE_ATTEMPTS_BLOCKED` (429), `VOUCHER_EMPTY`, `VOUCHER_NOT_READY`, `HOLDING_VOID`, `HOLDING_NOT_REFUNDABLE`. Reused: `PAYMENT_AMOUNT_MISMATCH`, `PAYMENT_METHOD_UNAVAILABLE`, `BOOKING_BLOCKED`, `COMPANY_INCOMPLETE`, `GATEWAY_UNAVAILABLE`, `CONFLICT`, `NOT_FOUND`, `FORBIDDEN`, `VALIDATION_FAILED`, `INVALID_VAT_RATE`.

**Client impact:** web `npm run generate-api`; mobile regenerates in `verify`; `api/openapi.json` re-dumped.

## 8. Services and concurrency

### 8.1 Module map
- `src/products/catalogue/` products; `src/products/discounts/` rules and codes; `src/products/codes/` the gate and attempts; `src/products/passes/`, `memberships/`, `vouchers/` holdings; `src/products/sales/product-sales.service.ts` order and fulfilment; `src/products/tenders/products-tenders.service.ts` (`offers`, `coverage`, `apply`, `returnOnEnd`, `reapply`, `heldByBooking`); `src/products/cron/products-work.task.ts`; `src/products/mail/membership-mail.source.ts`; `src/products/merge/products-profile-merge.ts`; `src/products/data/products-personal-data.ts`.
- **Who calls whom:** booking → products (like booking → benefit-cards), pricing ← products' rule loader through a pure input, payments → products, products → sales public surface. Products never imports booking or payments.

### 8.2 Fulfilment (`ProductSalesService`)
```ts
createOrder(tx, { profileId, product, staffId }): Promise<{ orderId, lineId, duePartId, amountMinor }>
fulfil(tx, { orderId, lineId, actor, now }): Promise<'fulfilled' | 'already'>
```
`createOrder` writes the order, one `product` line (`label` = name at sale, `productId`, `vatRateBp`), one `charge` due part due now. **It posts nothing.** `fulfil` is idempotent through the unique `orderLineId`: holding, its allowances or group row, then the charge (§3). An order that never gets paid has no entries, so it owes nothing and shows nowhere: no status write and no sweep.

**Fulfilled even if the product has been archived meanwhile:** the customer paid for what they were shown.

### 8.3 Sale routes (`src/payments/products/`)
`payments-not-from-domain` forbids `products` from importing payments, so the routes that join a sale and money live on the payments side.
- **Online:** `onlineBlocked` refuses (ADR-0064), `soldOnline`, `active`, gateway offered or credit covering it, terms accepted. `createOrder`; a `Payment` `created` with one part, `heldOrderId` null, `creditReservedMinor` per credit §2.4; `startForOrder` (T5c) with the product's label. In full by credit: `fulfil` and `CreditSpendService.spend` in one transaction, no gateway. In `PaymentConfirmer.applyState`, for `paid`: before allocation, `fulfilOrders(tx, payment)` calls `fulfil` for every `product` line in the payment's orders, so the charge exists when the payment posts. **Late money is no problem here:** nothing scarce is held, so a product paid after a cancel is still delivered.
- **Desk:** `RecordProductSaleDto`; company gate; `LIVE_PROFILE`: a sale is a write about a person; `clientRequestId` replay answers the first result; no online rule. `createOrder`, `fulfil`, then the desk service's `record` with the due part: order of operations matters, since `record` refuses what isn't outstanding (409 `NOTHING_DUE`). `prepare` for a voucher after commit.

### 8.4 Voiding (`src/payments/products/void-holding.service.ts`)
Refund permission, `clientRequestId`, a lock on the holding's order.
- **Pass:** refund = −balance of its account; `adjustment` uses bring every allowance to 0; `voidedAt`; a free-time pass cannot be voided alone (409 `HOLDING_NOT_REFUNDABLE`) and goes with its membership.
- **Voucher:** refund = its balance; `voidedAt`; a voucher with no value left is 409 `HOLDING_NOT_REFUNDABLE`.
- **Membership:** the staff member enters the amount, up to what was paid and not refunded; group row revoked; free-time pass voided; `voidedAt`. A use already drawn keeps its booking.
- **Imported:** no order line → this route answers 409 `HOLDING_NOT_REFUNDABLE`: the old system took the money, and it refunds outside (migration ADR-D's "money paid in the old system refunds to credit only" names only bookings; a holding has no line to walk). **Owner's decision, 2026-11-03:** `POST …/void/imported` ends it with no refund, on the same permission, with a reason code in its audit line: what it still holds leaves as `order_adjustment`, Dr the holding, Cr `migration_equity`. Not revenue, nothing paid out. A pass with uses on a booking still to come refuses as a sold one does. A membership's group row goes with it.
- **Refund:** `order_adjustment`, then `RefundsService.request` with `bookingId` null. T2's write-down clause doesn't apply: the adjustment already made the order overpaid.
- **Manual refund** on such a payment (`POST /payments/:id/refunds`) answers 409 `HOLDING_NOT_REFUNDABLE` with "use the holding": otherwise money would go back while the pass stays usable.

### 8.5 Workers (`src/products/cron/`, ADR-0057)
`ProductsWorkTask`, every 5 minutes, `src/cron/products-work.ts`, `TenantDb.run` per centre, a failing centre logged by id and skipped, non-zero exit at the end. Steps: prepare vouchers (at most 50 per run, outside any transaction); `membership_expiry` rows; prune `CodeAttempt`. Suspended centres skip mail and prepare.

### 8.6 Concurrency, tenancy
- **RLS** forced on the new tables. **"Is this mine?" (XC-3):** `/me/*` by the caller's profile and its merged ids; a pass of another customer at checkout reads as 409 `PASS_NOT_APPLICABLE`, the same as one that doesn't apply.
- **Locks:** `lockOrder` first, ascending id; then `PassAllowance` `updateMany where id, version`; then `postLedger`'s `version` bump. A loser answers 409 `CONFLICT`. Two orders drawing one pass in parallel: one wins; the deferred triggers are the last word.
- **`postLedger`:** `AccountRef` gains `{ kind: 'pass', passId }`, `{ kind: 'gift_voucher', voucherId }`; `accountColumns`, `keyOf`, the account read and `VERSIONED` follow. `SystemAccountKind` already excludes both.
- **No external call in a transaction:** gateway, document store, PDF rendering.
- **PGlite:** a refused deferred trigger shows as missing rows, no throw (T0's note). Guard tests use `SET CONSTRAINTS ALL IMMEDIATE` or the pg suite.

## 9. Erasure, copy, merge, restore, import

### 9.1 `PERSONAL_DATA_MAP`
| Table | Holds | In copy | At erasure |
|---|---|---|---|
| `product_pass`, `product_pass_allowance`, `product_pass_use` | holdings | yes | **Kept, anonymous** (GDPR §7.1): the holder link stays on the anonymised profile |
| `product_membership` | holdings | yes | Kept, anonymous. Its group row goes with the map's existing hard delete (FK from the group row to the membership) |
| `product_gift_voucher` | purchase | yes, no code, no hash | `purchaser_profile_id` set null; **the voucher stays valid**, because someone else may hold it |
| `document` of `voucher_pdf` | code, value, centre; no name | no | Stays: `subject_profile_id` null, `sensitivity internal`, no `retainUntil`. A bearer's value must not vanish with the buyer's account |
| `product_discount_code_redemption` | who used a code | yes | Kept: the use counts; the profile is anonymous |
| `product_code_attempt` | failed attempts, address hash | no: pruned within the hour | Deleted for the profile |
| `product`, `product_pass_item`, `product_discount_code`, `pricing_discount_rule` | configuration | no | Not personal |

### 9.2 Step and blocker (`ProductsPersonalData`, injects nothing)
- **Blocker `pass`:** a usable pass whose account holds value. Self-service is refused with what is left; the admin may pass `acceptPass`; the anonymise job proceeds. It is prepaid money with nobody left to use it, so it is treated like credit (GDPR §7.1 binding says "a step"; adding a blocker is the stricter reading, §17 call 13). A free-hours pass or a membership is not a blocker.
- **Copy** (`export`): `passes` with allowances and uses; `memberships`; `vouchers` as `{ id, name, last4, faceValueMinor, remainingMinor, validUntil, createdAt }`; `discountCodesUsed`. The canary plants a code and asserts it is absent; there is none to find, by construction.

### 9.3 Merge (`ProductsProfileMerge`, injects nothing, ADR-0060)
Moves `Pass.holderProfileId`, `Membership.customerProfileId`, `GiftVoucher.purchaserProfileId`, `DiscountCodeRedemption.customerProfileId`. `PassUse` has no profile. Group rows go through the existing `membership-merge`; two overlapping rows keep the longer. `membershipId` stays. Preview counts equal merge counts. **`maxUsesPerCustomer` after a merge** may now be exceeded on paper: nothing re-checks history.

### 9.4 Restore (ADR-0034)
Catalog-driven; holdings, uses and ledger restore as a unit. `product_gift_voucher_code_once` and the append-only grants bind `bts_app` only, with the same `app.platform_restore` condition as `billing_document_immutable`. **A restore can bring back spent value**, like every balance; the restore dialog's caption from payments §7.7 covers it and gains "permanentky a poukazy".

### 9.5 Import (migration §7.7, binding; definition of done)
Steps in `IMPORT_STEPS`, §3.3's order, classified in `IMPORT_COVERAGE`:
- **`products`:** `Product`, `ProductPassItem`; no `orderLineId` anywhere below.
- **`discount_codes`:** `DiscountRule`, `DiscountCode`, `maxUses` reduced by what was used (the coverage table in the migration design). A short source code loads as it is, with a report warning: VOU-3 governs what we generate.
- **`passes`:** `Pass`, `PassAllowance` per activity row, `opening_balance` `PassUse` per migration §7.6.
- **Pass value (the posting migration §7.6 left to this card):** `valuePerUseMinor` from the source, else 0. **When above 0:** `opening_balance` Dr `migration_equity` / Cr `pass` for `remaining × value`, so a later use behaves exactly as a sold one. **When 0:** no account, and a use earns the booking nothing (E16). Migration §7.2's check becomes Σ `migration_equity` = Σ credit + Σ vouchers + **Σ pass value** + Σ future settled − Σ debts; this card edits that one assertion.
- **`memberships`:** `Membership` + group row, `source imported` kept on the row as it is today; no free-time pass unless the file holds one, because a period in progress has an unknown remainder.
- **`gift_vouchers`:** hash from staging, `codeLast4`, `opening_balance` per migration §7.2, `documentId` null, `purchaserProfileId` null. No PDF: the customer holds the old paper. **`voucherCodeHash` is exported from one pure file**, so the import and the gate normalise identically; a legacy code with lower-case letters must still match (§14).
- **Waits for:** the data-migration plan's I9 and I10 (`IMPORT_STEPS`, `src/import/`), which are not on main. Until then each step's writer is a function of this card with its own test, and the `pending` format entries keep `commit` honest.

## 10. Audit
`AuditedEntity` gains the following, with `AUDIT_CATEGORIES`, `AuditActionEnum` and the `auditLog.action.*` keys in cs and en. Values are ids, enums, figures and field names; **never a code, a hash or a name.**

| Entity | Category | Values |
|---|---|---|
| `Product` | settings | the fields changed, old and new (XC-26, ADM-5) |
| `DiscountCode` | settings | ids, validity, limits, last 4 of the code |
| `ProductSale` | money | product id, kind, price, order id |
| `Pass` | money | applied, returned, drawn, adjusted (reason), voided: pass id, booking id, uses |
| `GiftVoucher` | money | voided: voucher id, last 4, amount. A desk redemption is `Payment.created`, as a desk credit spend |
| `Membership` | money | voided: membership id, amount |

Online sales and redemptions are not audit entries: no staff actor, and ADM-5 is staff actions (payments §6). `AUDITED_WRITES` is in the plan.

**XC-16:** `GET /reception/customers/:id/holdings` is part of the card's already logged view, so it writes nothing. `GET /reception/vouchers/:id/pdf` writes `document_download` (as payments §2.13), because a printed code is spendable money.

## 11. Dependency-cruiser rules (`api/.dependency-cruiser.cjs`)

| Rule | From | To (forbidden) | Task |
|---|---|---|---|
| `products-public-surface` (new) | `^src/(?!products/)` | `^src/products/` except `products.module`, `tenders/products-tenders.service`, `sales/product-sales.service`, `holdings/holdings.service`, `codes/code-gate.service`, `discounts/discount-inputs`, `vouchers/voucher-issuer.service`, `vouchers/voucher-code`, and the class files of the merge step, data step and cron task, bound as `merge-steps-inject-nothing` allows | V2 |
| `products-not-to-domain` (new) | `^src/products/` | `^src/(booking\|payments\|benefit-cards\|customer-desk\|customer-data)/`, except the merge and data port files | V2 |
| `product-rules-pure` (new) | `^src/products/passes/pass-coverage\.ts$`, `^src/products/vouchers/voucher-code\.ts$`, `^src/booking/bookings/tender-allocation\.ts$`, `^src/booking/cancellation/ended-tenders\.ts$`, `^src/booking/availability/booking-horizon\.ts$` | `^(generated\|src/prisma\|node_modules/@nestjs\|node_modules/@prisma)` | V3 |
| `pdfkit-only-in-billing-pdf` (changed) | adds `src/products/vouchers/voucher-pdf.ts` as allowed | `pdfkit` | V6 |
| `merge-steps-inject-nothing`, `personal-data-steps-inject-nothing` (changed) | add the two new step files | as is | V11 |
| `ledger-private`, `sales-public-surface` (changed) | as is | both admit the pure `ledger/product-postings` | V1 |
| `payments-not-from-domain` (changed) | `from` gains `products` | `^src/payments/` | V2 |

The posting itself stays `LedgerService.post`; `src/sales/ledger/product-postings.ts` only builds the `EntryDraft`s of §3 and is pure. Web: `features/products` (admin), `features/passes` (account), `components/payment/` for the desk's additions; `features-not-to-each-other` unchanged.

## 12. Seed (`api/prisma/seed/products.seed.ts`, task V13)
Idempotent, sharing the ledger seed helper (`clearSeededLedger`, whole transactions).

- **jih, products:** pass "Mix 8" = 5× Squash + 1× Sauna + 2× Tenis, 6 months, 1 800 Kč; "Squash 10×", 6 months, 2 900 Kč; "Padel ráno 8×", desk only, 3 months, 2 400 Kč. Membership "Členství roční", 4 800 Kč, 12 months, group "Členové" (`joinRule membership`), 21 days, 120 free minutes of Squash; "Členství měsíční", 249 Kč. Voucher products 500, 1 000, 2 000 Kč, 12 months. Activity "Sauna", `bookable false`. An archived product with a sale.
- **`test-customer`:** Mix 8 with 3 of 5 Squash, 1 of 1 Sauna, 2 of 2 Tenis left, so a 90-minute Squash draws 2 live. A second pass, expired yesterday with 2 uses left, not offered. A voucher 1 000 Kč with 400 used, 600 left, with a fixed dev-only code, named in the seed and `.wiki/dev-environment.md` so a tester can type it.
- **`test-customer-trusted`:** "Členství roční" ending in 7 days, unreminded, so the worker writes the row; free-hours pass with 2 uses.
- **A pass product edited after sale:** a second product "Mix 8 2027" sold at 1 800 Kč and repriced to 2 000 Kč afterwards: the sold pass keeps 225 Kč per use, a new sale gets 250 Kč (XC-26).
- **`JARO20-…`:** 20 % off Badminton, valid in March, 50 uses, 49 used; a second code, live now, so a tester can apply one today: `LETO-…` 10 % on Squash, no limit.
- **sever:** one pass, one voucher product, EUR, no gateway: desk sale only, `soldOnline` offers nothing to buy online.
- **Test flows, not rows:** 10 wrong codes → blocked; a parallel last use; a cancellation with each fee.
- **Seed-card lines moved:** "Eva holds one with 3 squash uses left" uses `test-customer`, which can sign in; the existing Eva Svobodová profile cannot.

## 13. Web (strict)

**Routes:** `ADMIN_PRODUCTS_ROUTE` `/admin/products/:tab`, beside credit's `/admin/products/credit`; `PASSES_ROUTE` `/credit/passes`, beside credit's `WALLET_ROUTE` `/credit`; `PRODUCT_CHECKOUT_ROUTE` `/credit/passes/buy/:productId`.

### 13.1 Screens
**`screen-admin-products`** → `features/products/`: `ProductsView.tsx` with the drawn segmented tabs (short fixed set), per-tab list plus editor (`ad-split`). Credit's D-K3 leaves the tab row to this card: `components/product-tabs/` holds it, with credit's tab linking to `features/credit-settings`. Nav "Produkty" lands on the first tab.
- **Permanentky:** per-field autosave (`AutosaveCell`, owner's rule) replaces "Uložit permanentku" (D2). Service rows: `AppSelect` for the activity (open-ended), uses per `numberInput.ts`. "Přidat službu". Validity `AppSelect`: Bez omezení, 1, 3, 6, 12 měsíců, Do data (date picker). Price `numberInput` with the unit; VAT `AppSelect`, nothing preselected (ADR-0046). Toggles "Prodávat online", "Prodávat na recepci". Badge "V prodeji · 41 prodaných" from `soldCount`; `ArchivedTail` below the list. **"Nová permanentka"** opens a dialog with the required fields, because a half-made product isn't valid for autosave.
- **Členství, Poukazy, Slevové kódy:** G-V1, G-V2, G-V3. A code is shown once created, with a copy button. The code cannot be typed: the prefix field can.
- **No KPI tiles and no explainer cards.** One caption line where the mock has it.

**`screen-account-passes`** → `features/passes/PassesView.tsx`: as drawn, with the drawn `Kredit | Permanentky` control added to credit's wallet too (credit CP7 leaves it to this card; `components/wallet-tabs/`); cards with `cu-progress` per allowance; membership card with its badge at ≤ 30 days and "Prodloužit o rok · 1 990 Kč" only when `renewProductId` is set. "Koupit" list. **Moje poukazy** (G-V5): last 4, what's left, validity, "Stáhnout PDF", "Připravuje se" while preparing. Ended ones in a tail. Figures only from `HoldingsDto`.

**Product checkout** → `features/passes/ProductCheckoutView.tsx` (G-V6): the checkout's composition without the hold's countdown: summary card, terms consent, the gateway's tiles and credit's tile for a pass or a membership (`PaymentMethods.tsx` reused), "Zaplatit 1 800 Kč". For a membership "Platí od … do …" from the DTO. For a voucher "PDF najdete v účtu po zaplacení". Offered only where the gateway is; otherwise the "Koupit" list says "Koupíte na recepci" per item sold at the desk.

**Payment return** (`PaymentReturnView`, G-V7): paid on a product order → "Zaplaceno", what was bought, "Moje permanentky". `MyPaymentDto` gains `productName: string | null`.

**`screen-booking-checkout`** → `features/checkout/` (G-V8):
- Pass tile per offer: name, "zbývá 7 z 10 vstupů · použije 1" as drawn; with a remainder, "doplatek {amount}". Selecting it re-prices via `/booking/price`. MultiSport and pass exclude each other.
- The one code field (`Slevový kód nebo dárkový poukaz`, placeholder without an example, D3). Applied states as rows below: "Sleva 20 %, −74 Kč" with "Odebrat"; "Poukaz ••••3F7K, použije se 200 Kč" with "Odebrat". Refusal states: each `reason`, and blocked "Zkuste to prosím za chvíli". Max one of each kind.
- The summary lines follow: court, add-ons, sleva, permanentka, poukaz, kredit, doplatit. The button: "Zaplatit 170 Kč" or, with nothing left, "Potvrdit rezervaci".
- `TENDERS_CHANGED` refreshes and says so.

**`screen-reception-customer-card`** → `features/customers/card/`: "Permanentky a členství" section as drawn, from `holdings`: uses and "do …"; a non-bookable allowance with "Odečíst vstup" (G-V9); row menu with "Vrátit a zrušit" for those who may refund; vouchers bought by this customer. `cardActions.ts` gains "Prodat permanentku" (primary row, as drawn) and "Prodat poukaz" (the "…" menu, as drawn). Selling a membership has no button of its own in the drawing: all three kinds share one dialog, titled "Prodat produkt" (D4).

**`SellProductDialog`** → `components/product-sale/` (G-V9): product `AppSelect` (open-ended), summary, the same tender tiles as `TakePaymentDialog`, change from `preview`, "Prodat 1 800 Kč", saved state with a receipt link and for a voucher "Vytisknout poukaz".

**`TakePaymentDialog`** (G-V10): a pass tile above methods; code field for a voucher; amount from the server.

**Booking panel and dialogs:** `reception-calendar/detail`: "Permanentka · 2 vstupy" row and "Vrátit vstupy". `CancelDialog`, `NoShowDialog`, `MoveConfirmDialog`, and the customer's cancel: G-V11, lines from the preview. Hover card line (mock's "· permanentka").

**Activity and group forms:** `features/catalogue` gains autosaved switches "Permanentky" and "Poukazy" beside "Platba online", and "Rezervuje se" (`bookable`); `features/customer-groups` gains join rule "Členstvím" (G-V12).

**Voucher PDF** (G-V13), **`membership_expiry` mail** (G-V14). `docs/testing-guide.md`: "Permanentky", "Členství", "Poukazy", "Slevové kódy".

### 13.2 Deviations from the mockups (each gets its strict-mode line in the running notes)
- **D1** Fixed voucher values instead of "500–5 000 Kč" (§2.1).
- **D2** Autosave replaces "Uložit permanentku" (owner's rule); a creation dialog is added.
- **D3** The field's placeholder "např. JARO10" goes: VOU-3 makes codes long and random, so the example would mislead.
- **D4** One "Prodat produkt" dialog from the primary button; "Prodat poukaz" in the menu opens it preset.
- **D5** Validity loses "vlastní": months and a date cover what the card asks, and a custom length is a second number field for nothing.
- **D6** Discount codes aren't offered at the desk (§17 call 12); `screen-reception-payment` has none drawn either.
- **D7** Mix 8's drawn 3 200 Kč becomes 1 800 Kč in the seed, per the card's seed line; drawings keep theirs.

### 13.3 Copy (binding; cs + en; neutral; promises only what the system does)
- Preview, fee above 0 with a pass: "Vstupy z permanentky ({n}) se nevrací." Fee 0: "Vstupy z permanentky ({n}) se vrátí."
- Refund split, voucher: "{amount} se vrátí na poukaz."
- A receipt's tender: "Uhrazeno poukazem".
- Refund to a voucher, mail and status: "{amount} jsme vrátili na poukaz." with "Vráceno", as a credit refund (payments §10.3).
- A voucher's or a pass's value held by a live payment: "Část je právě rezervovaná v rozpracované platbě."
- Membership reminder: subject "Členství {name} končí {date}", "Členství {name} platí do {date}. Prodloužit ho můžete v účtu nebo na recepci."
- Voucher PDF: "Dárkový poukaz", the centre's name and look (TEN-5), value, the code, "Platí do {date}" or nothing, "Uplatníte při platbě rezervace online nebo na recepci." **No "non-refundable", no promise about what happens at expiry**, until the lawyer answers (§19 L2).
- Blocked: "Příliš mnoho pokusů. Zkuste to prosím za chvíli." Wrong: "Tento kód neznáme."
- Void dialog: "Vrátí se {amount} a zbývající vstupy propadnou." (pass), "Vrátí se {amount} a poukaz přestane platit." (voucher), "Členství skončí dnes." (membership).
- All `errors.<CODE>` in cs and en.

**Checklist (strict):** tokens only; `--mui-*` asserted on the pass tile, a progress bar and a price; ≥ 44 px on tiles, rows and dropdowns; raised surface on floating panels; every figure from the server; every string through `t()`.

### 13.4 Gap drawings (patched into `docs/html/files/mockups.html` before their web task; strict forbids building without)
- **G-V1** Membership editor: period, group, horizon, free hours, autosave states, creation dialog.
- **G-V2** Voucher editor: value = price, validity.
- **G-V3** Discount code list and creation dialog: prefix, % or amount, activity `AppSelect`, limits, the generated code with its copy button, used count, archived tail.
- **G-V4** Pass editor: autosave states, validity with a date, archived tail, new-product dialog; `screen-admin-products` minus "Uložit".
- **G-V5** Account: vouchers with preparing, usable, used up and expired; an expired pass; empty; a membership with no renewal.
- **G-V6** Product checkout, three kinds, phone and desktop, blocked customer, nothing to buy.
- **G-V7** Return page for a product; a product paid in full by credit, with no gateway.
- **G-V8** Checkout: pass tile covering all, covering one of two courts, with an add-on left; the code field's applied rows and refusals; nothing left to pay; `sever` with no gateway and only a code field.
- **G-V9** `SellProductDialog` for each kind, saved state; card rows with "Odečíst vstup"; void dialogs; adjust dialog.
- **G-V10** `TakePaymentDialog` with the pass tile and the voucher field, the amount capped at what it holds.
- **G-V11** Cancel, no-show and move lines for uses kept, uses returned, voucher split; panel row.
- **G-V12** Activity switches, "Rezervuje se" off for Sauna, group join rule "Členstvím".
- **G-V13** Voucher PDF in the centre's look, light paper only, test watermark.
- **G-V14** `membership_expiry` mail.

## 14. Tests per risk (high: money, permissions, personal data)

| Risk | Suite | What must be pinned |
|---|---|---|
| Ledger zero-sum and values | `test/products/product-postings.e2e-spec.ts` | E1–E18 entry by entry with balances; `pass` and `gift_voucher` past zero refused at commit (pg, and `SET CONSTRAINTS ALL IMMEDIATE`) |
| Pass allocation | `test/products/pass-coverage.e2e-spec.ts` (pure) | 60→1, 90→2; 1 use and two courts; a later shorter court fits; add-ons out; surcharge in; cap at `settledByOthers`; residual on the last use |
| Parallel draw | `test/pg/pass-concurrency.e2e-spec.ts` | Two orders, 1 use left: one wins, 409 for the other; remaining never below 0; same for a voucher with value for one |
| Exactly-once fulfilment | `test/payments/product-order.e2e-spec.ts` | The same notification twice → one pass, one charge, one receipt; refresh and push in parallel (pg); late money still fulfils; a product archived before `PAID` still fulfils |
| Tender order, `confirm` | `test/booking/checkout-tenders.e2e-spec.ts` | Code, then pass, voucher, remainder; `NONE` only at 0; prepay customer with full pass; `TENDERS_CHANGED`; pass + discount refused; pass + cards refused; cards + voucher allowed |
| Tender order, `pay` | `test/payments/online-tenders.e2e-spec.ts` | **Nothing posted before `PAID`**; an expired hold posts nothing; a live payment's reservation lowers what a second order sees of the voucher and the pass; it stops counting at cancel, failure and after 8 days; a shortfall after a planted direct write → `too_late`, whole refund, nothing half-confirmed; with credit too, the voucher posts before credit before the gateway; snapshot holds no code |
| Cancellation | `test/booking/tender-cancellation.e2e-spec.ts` | `endedTenders` per row; each of E7–E9, E13, E14; expired voucher → walk; no-show; a two-court order with one court on a pass; fee above total; preview figures equal what happens; **revenue after a kept use reads `v`** |
| Move | `test/booking/tender-move.e2e-spec.ts` | Same length new price; longer draws more; too few uses reopens; off validity reopens; discount kept after the rule expired |
| Discount | `test/products/discount-codes.e2e-spec.ts` | Percent, amount across two courts, cap, VAT line, fingerprint changes, total includes it, fee on net; validity edges in centre time; activity; last use parallel (pg); per customer; expired; archived |
| Guessing | `test/products/code-attempts.e2e-spec.ts` | 10 failures block by profile and 30 by address; **the failures survive the refusal's rollback**; every code-taking route counts; block lifts after 15 min; right code during a block is refused; prune |
| Code secrecy | `test/products/code-secrecy.e2e-spec.ts` | The code absent from every response but the PDF, from audit, logs (`LOG_BODY_ENABLED=true`), snapshots, export; hash column set once; a voucher before `prepare` not redeemable; prepare crash leaves a redeemable-free row and a retry issues a new code |
| Membership | `test/products/memberships.e2e-spec.ts` | Dates, month end, DST-free local dates; renewal contiguous, no overlap violation; member price from `validFrom`; horizon (§15 case 1) on both reads and the hold; ends on `endsOn`; imported row; reminder once, none after renewal; preference off |
| Void and refund | `test/payments/void-holding.e2e-spec.ts` | E17; permission 403; replay; used-up voucher; free pass; imported; manual refund on the payment refused |
| XC-26 | `test/products/products.e2e-spec.ts` | Price and items edited → sold pass unchanged; archived not sold but what exists works; audit old and new |
| Erasure, copy, merge | `test/customer-data/products-data.e2e-spec.ts`, `personal-data-map`, `export-canary`, `erasure-canary`, `test/customer-desk/products-merge.e2e-spec.ts` | §9; a voucher stays spendable after its buyer is erased; a merged duplicate's pass works for the survivor; preview equals merge |
| Restore | `test/platform/snapshots.e2e-spec.ts` | Round trip with uses, hash and a voided voucher, as `app.platform_restore` only |
| Import | beside migration's `money.e2e-spec` | Pass with value and without; `Σ migration_equity` with pass value; legacy voucher code matches through the gate; re-run posts a delta only while nothing else is on the account |
| Tenancy | `tenancy-invariants`; `expectForeignCentre404` | Every id; `sever` can't see jih's pass; a voucher code of another centre reads as wrong |

**Security test plan**
- **Customer routes** (`expectSignedIn`): no token 401; another customer's pass at checkout, voucher PDF → 404 or `PASS_NOT_APPLICABLE`; guest refused; `onlineBlocked` refuses a purchase; a client-sent price, amount or `valuePerUseMinor` refused by the whitelist.
- **Staff routes** (`expectStaffProtected`): 401; customer token → 404; foreign-centre staff → 404; no `otp` → 403; reception on `/products`, `/discount-codes`, `adjust` → 403.
- **Refund permission:** reception without it → 403 on all three void routes; with it → allowed.
- **Support** (`expectSupportProtected`): active grant → 404; `SUPPORT_ROUTES` unchanged.
- **Whitelist 400s:** unknown fields; a `code` on `CreateDiscountCodeDto`; a system reason on void; zero, negative and fractional amounts and uses; wrong kind combinations.
- **Direct writes as `bts_app`:** UPDATE and DELETE on `product_pass_use` refused; `code_hash` changed refused; overdraw refused; a `pass` account with no `pass_id` refused.
- **Files:** another customer's voucher PDF 404; reception's download logged; `nosniff`.

## 15. Review focus, and the cases most likely to bite
**Review focus**
1. **Failed attempts commit outside the request's transaction.** Otherwise VOU-3 passes every test that reads the response and never blocks anyone.
2. **Nothing posts before `PAID`, and reservations count only while live.** A hold that expires has no pass or voucher path to undo. A reservation read in one place (`available`) and missed in another (`passOffers`, the desk) lets the same use be sold twice.
3. **`discount` in `TOTAL_LINE_KINDS`, `reversalOf`, `currentPriceLines`, `linesFromQuote`.** It isn't there today (`order-lines.ts`). A missing one makes `bookingConfirmed`'s assert fire, or a move drop the discount silently.
4. **`endedTenders` before `refund`, and the amount passed on is `walkRefund`.** Passing the total pays a pass's value out as money and corrupts `W`. Voucher money always returns to the voucher, or to credit if expired, never as cash.
5. **Reversals read the booking's entries.** A recomputed value drifts after a residual draw or a price edit.
6. **The code in `Payment.checkoutSnapshot`, a log, an audit value or an export:** ids only.
7. **`fulfil` before the money on both paths**, and idempotent through the unique line.
8. **The widened guard, `VERSIONED` and `ledger_account_owner` all include both kinds.** Any one missing fails only under a race or on first posting.
9. **`updatedBy` and `actorKind`:** no customer's account on `PassUse`.
10. **Copy says what happens:** no claim about refundability or expiry; gender-neutral; no tile with a KPI.

**Cases most likely to bite**
1. **The horizon isn't enforced on a hold.** `horizonDays` is read only by `booking-availability.service.ts` as `lastDate`. A client can already hold beyond it, so MEM-1's extension would be a display. `assertBookable` gains the check for every customer, which may move a test or two; a desk booking keeps "no horizon".
2. **A 1 Kč off rounding at the last use** breaks nothing thanks to the "what's left" draw; a refund after it reads entries, not `value`.
3. **Voucher plus a two-court cancel:** the voucher's entries are per booking, so cancelling one court returns only that court's share.
4. **A pass settled, then `settledByOthersMinor` for cards at check-in:** cards are refused on such a booking in the first place, but a voucher on the remainder must cap coverage, or settled passes total.
5. **`withCards` callers.** `confirm`, `/booking/price` and the desk's check all branch on it; replacing it must keep "cards with 0 left is pay later by nature", not `NONE`, or the benefit attention disappears.
6. **Daily summary:** a product sale's row needs an item label with no booking (`label facts`, T8), and voucher redemptions are not rows at all.
7. **`documentLines` on a `product` line**, which T3 reads from `TOTAL_LINE_KINDS` if written naively; a sale receipt with no lines is a real risk. Also T3's `allocation.ts` with `bookingId` null.
8. **`customer-bookings-reader` and `MyOrders` assume every order has bookings.** A product order must not appear as an empty row or a 500.
9. **`owedPastDue` and a product due part.** Charge due now with no entries owes 0. Fine until `fulfil` runs without the money: desk order is one transaction, online fulfils in the money's. Pin both.
10. **Merged profile checking a pass:** holder match through `mergedProfileIds`, or a merged customer loses a paid pass at checkout.
11. **Keeping one group per membership with a voided middle period.** A void revokes only that row; later periods keep their dates, with a gap.
12. **Timezone at the validity edge:** a pass valid until 31 March, play at 23:30 local on 31 March, UTC 1 April. Local dates only.
13. **Free-time pass in `HoldingsDto` beside a sold one:** `fromMembership`; a void of the pass alone is refused.
14. **A restore** after spending: value comes back; the caption says so.
15. **Citext on the code** needs the extension present in PGlite; the pricing `citext` precedent applies. Check before relying on it.
16. **`postLedger` reads accounts with an `OR` of columns:** the new columns must be in the select and in `none`, or a pass account matches `order: null` shapes.

## 16. Seams with other cards

| Card | Seam | Who owes what |
|---|---|---|
| **Credit** | Step order §4.1 | Fixed here: `tender-allocation.ts` covers steps 1–3; credit's draw takes "the remainder after steps 2–3" where credit §2.4 says "after cards". If C5 lands first, V5 changes that input; if V5 lands first, C5 reads it |
| Credit | `confirmPaid`'s named point | Order within it: pass settlements, voucher `Payment`, credit `Payment`, gateway posting |
| Credit | `RemainderMethodEnum` | `CREDIT` is credit's; `NONE` is this card's. Both join the same list |
| Credit | `Tender`, `tenderPosting`, `refund-split`, `receiptMailWanted`, `byMethod`, `TakePaymentDialog`'s tender list | Credit's seams (credit §8.1) take one more case each: `voucher`. No separate paths |
| Credit | Live-payment predicate | One function shared by `creditAvailable` and voucher and pass availability. Whoever lands first creates it in `src/sales/ledger/` |
| Credit | Paying a pass or membership with credit (credit §8.6) | This card: V14, through `CreditSpendService.spend`, on a due part. Waits for C3 and C5 |
| Credit | `screen-admin-products` tab row; the `Kredit, Permanentky` control | This card adds both shells (credit D-K3, CP7). If W1 or W2 land before CW4 or CW1, that tab or link joins when credit's route exists |
| Credit | Migrations, Choices | Credit's 98–102 first; re-time and renumber on rebase |
| **Payments T3** | `settle` and `allocation.ts` with `bookingId` null (asked by credit §8.1); `documentLines` on `product` lines, and a rate of 0 gives no VAT row (same); `syncPaid` | This card waits |
| **Payments T2** | `RefundsService.request` with `bookingId` null; `refund-split` exhaustive over `Tender` (asked by credit §8.1); `cancelCore`'s refund call | This card waits, then adds the row and wraps the amount |
| **Payments T5a** | `applyState`'s named point for a payment with no `heldOrderId` → `fulfilOrders` (asked by credit §8.1); `confirmPaid`'s named point; `prepare`'s amount and parts function; `PayOrderDto` | This card waits, then extends |
| **Payments T5c** | `startForOrder` takes a label and assumes no booking (asked by credit §8.1); reconcile covers product payments | This card waits |
| **Payments T7** | `pdfkit` dependency; `MailContent`; the document store's `storeBinary`-style entry | V6 waits for the dependency |
| **Payments T8** | Daily row label for a product line | V7 adds a source |
| **Payments W1, W2** | `PaymentMethods.tsx`, `TakePaymentDialog.tsx` | Web tasks wait |
| **Data migration I0, I9, I10** | `IMPORT_STEPS`, `IMPORT_COVERAGE`, `format/pending` | V12 waits; migration §7.2's assertion gains pass value |
| **Benefit cards** | `withCards` semantic kept; `settledByOthersMinor` reads settled; `minutesToAdd` refuses a card on money | Already in place from payments' P8 |
| **Customers, calendar, check-in** | Card section; panel row; `passUse` in DTOs | Additive |
| **Camps (P4)** | Nothing blocks: products add no assumption about resources; `DiscountRule` takes sibling rows; voucher allocation walks N due parts by `dueAt`; `PassUse.bookingId` nullable; family use is a wider holder check | Stated so nobody narrows it |

## 17. Decisions recorded (architect's calls, overrulable)
1. **A pass covers a whole court or none.** Partial coverage of one booking would need a minute walk or a "half a use". PAS-2 says "whole uses".
2. **Value per use is equal across services and the residual falls on the last draw.** The drawing has no per-service figure.
3. **A pass-covered booking earns the use's value.** The difference to its price goes to revenue. Alternative: value equals the booking's price, which would leave the pass account wrong at every price band.
4. **Any fee keeps the uses; no fee returns them.** Simplest rule to state in one sentence on the preview; it can't produce a debt for a prepaid customer. Cancellations are rare (owner's memory), so the harsh edge is rare too.
5. **A voucher redemption is a `Payment`, and its money returns to the voucher whatever the target; if the voucher has expired, to credit.** Credit's reasons, aligned on purpose: one tender mechanism, a receipt, a refund walk. Money must not land where it can't be spent or leave as cash.
6. **A live gateway payment reserves voucher value and uses by columns,** as credit. A posting would need reversal on five exits; no reservation would refuse after the money moved. A discount's use isn't reserved.
7. **A product sale at the desk is paid on the spot.** A pass on tick is a debt whose goods are already used; nothing in the spec asks for it.
8. **A voucher does not buy products, and credit doesn't buy a voucher.** Each would turn a value with its own rules into a bearer one (credit with payout off into cash-like paper). Credit does buy passes and memberships (CRD-2). Later is additive.
9. **No separate e-mail with the PDF.** The account has it, the receipt mail goes as for any payment, and the desk prints it. Adding `voucher_issued` is one source and one enum value if owners ask.
10. **A voucher's code is generated when the PDF is rendered.** No code column, no new key.
11. **A discount use isn't returned on cancellation.** A returned use needs a rule for sibling courts and partial cancels. Cancellations are rare.
12. **Discount codes online only, and on court time only.** pricing §6.5 binds the second. Reception sets prices through groups and can waive fees; a code at the desk has no drawing.
13. **A usable pass with value blocks self-service erasure, like credit.** Same money, same protection; stricter than GDPR §7.1's "a step", which stays true for the rest.
14. **Pass or cards, never both on one order.**
15. **Fixed voucher values** (D1), **validity in months or a date** (D5).
16. **Discount strings are generated with an optional prefix.** VOU-3 and the drawing beat the card's plain `JARO20`, kept as the prefix.
17. **`Activity.paymentMethods` gains `pass` and `voucher` by backfill.**
18. **The reminder goes 7 days before the end**, the card's figure, one constant.
19. **The block is 10 failures per profile, 30 per address, in 5 minutes, for 15 minutes.** The card gives the first figure; the address limit is higher because a desk or a club's Wi-Fi shares one.
20. **An imported pass with a source value opens a ledger position**, closing migration §7.6's question.
21. **Horizon gets enforced on the hold** (§15 case 1), a correction beyond this card's letter, because the feature means nothing otherwise.

## 18. ADR drafts (draft, number at wiki-sync)
- **ADR-A — Products and holdings.** One `Product` table with kinds; what a customer holds copies its terms at sale; products archive, never delete; a sale's holding is unique per order line, so fulfilment is exactly-once and never posts without its cause. Refines ERD Choices 8, 9; implements XC-26. *Why:* one catalogue and one sale flow, with no way to deliver twice.
- **ADR-B — Pass and voucher value in the ledger.** Owner accounts with `version`, never past zero by the widened trigger. A pass-covered booking settles its order in full and earns the use's value; the difference goes to revenue. A voucher redeems value one to one. Reversals read the booking's entries. Extends ADR-0005, payments ADR-A. *Why:* XC-10, with every reader of `settled` unchanged.
- **ADR-C — Checkout tender order.** Discount, then a covering method, voucher, credit, remainder; a `none` remainder; a redemption is a `Payment`; nothing posted until the money arrives, and a live gateway payment reserves by columns that stop counting when it stops being live. Extends payments ADR-D and credit's reservation. *Why:* one mechanism for all tenders, and an expired hold still posts nothing.
- **ADR-D — Ending a booking paid with uses or a voucher.** Any fee keeps uses; no fee returns them. Voucher money is in the refund walk, returning to the voucher, or to credit if expired, never as cash. `RefundsService` never sees pass money. Refines payments §2.7. *Why:* whole uses, no debt for a prepaid customer, and a one-sentence rule on the preview.
- **ADR-E — Voucher codes and guessing.** The code is born with its PDF; only a hash and last 4 persist; one gate for every route taking a code; failures commit in their own transaction; limits per profile and address. Implements VOU-3; keeps ERD Choice 12. *Why:* a leaked database leaks no spendable money, and the limit survives rollbacks.
- **ADR-F — Membership grants through a group.** `joinRule membership`; one group row per period, contiguous on early renewal; horizon is the later of the activity's and the membership's, capped by its end; free time is a value-0 pass; manual renewal with a 7-day reminder. Implements MEM-1, MEM-2; refines Choices 9, 37. *Why:* prices, pay-later and limits already read memberships.
- **ADR-G — Discount rules are a price, not a tender.** A `discount` line in the engine's reserved stage, in the fingerprint and the total; one code per order; a move keeps the rule whatever its validity now. Implements VOU-2, pricing §6.5. *Why:* PRC-7 and fees need no special case.

## 19. Open questions

**This card closes:** `Online sale paths must call onlineBlocked` (passes, vouchers); merge steps for passes and membership products; migration §7.6's pass posting; the card's VAT line, moved to §19.1.

**New:**
- **Deployment entry** `products-work` (every 5 minutes). Owner: hosting.
- **Voucher PDFs' encryption at rest.** `Document.encryptionKeyRef` exists and `DocumentService` has no binary encryption path today, so a PDF holding a spendable code sits in the store as is; a stolen store is spendable until the code is voided. Owner: hosting, before go-live, with the store's choice.
- **A separate mail with the voucher.** Owner: owner's feedback after the pilot.
- **Passes covering classes and camps.** Owner: P4.

### 19.1 For the accountant (blocks going live, not building)
Nothing here is asserted as law. Each has one place where the answer goes.

| # | Question | Safe default until answered | Where it changes |
|---|---|---|---|
| A1 | **Gift voucher VAT.** Are our vouchers single-purpose (VAT at sale) or multi-purpose (VAT at redemption)? Does it differ where a centre has services at several rates? | Treated as multi-purpose, mirroring a credit top-up: the sale's receipt has rate 0 and no VAT row; the redemption's receipt carries VAT per the lines. If single-purpose: VAT moves to the sale, and the redemption's receipt loses it | `Product.vatRateBp` for vouchers; `documentLines` on a voucher tender |
| A2 | **A booking paid by a voucher:** is this receipt the right document at redemption, and what must it show? | A receipt per voucher `Payment`, "Uhrazeno poukazem", beside the other tenders' | `templateVersion` |
| A3 | **Pass VAT.** A prepayment at sale, or at each use? At the rate of the service? For several services at different rates, how is the price split? | The product's one rate on the sale's receipt; equal value per use | `Product.vatRateBp`, `valuePerUse` |
| A4 | **Membership VAT,** and revenue recognised at sale or across the period? | One rate at sale; recognised at sale | Same |
| A5 | **A pass or voucher void, and a refund back to a voucher:** credit note with the original's rate? Partly used? | Credit note for the refunded amount, through T2's path, also when the money returns to a voucher | `issueCreditNote` |
| A6 | **Unused value at expiry:** income, and when? Does the operational ledger need a breakage posting, or is the centre's accounting enough? | Value stays on the account and reads expired; no posting; no sweep | A later task over `credit_breakage`, or a new kind |
| A7 | **Revenue on a kept use with a fee:** is the use's value the fee's substitute for tax purposes? | The fee line prints as today; revenue is `v` in this subledger | `addFee` |
| A8 | **Slovakia:** do the answers differ? eKasa for pass and voucher desk sales? | Same build; payments §17 item 4 already holds SK back | Go-live checklist |
| A9 | **Discount on a VAT-inclusive price:** one negative line at the court's rate, enough? | Yes, per pricing §6.5 | Engine, template |

### 19.2 For the lawyer (blocks going live, not building)
| # | Question | Safe default until answered | Where it changes |
|---|---|---|---|
| L1 | **Withdrawal rights** for passes, memberships and vouchers bought online (distance sale): do they apply, for how long, and do sports services dated in advance escape them? | Staff can void and refund at any time; the system doesn't deny or promise withdrawal | Centre's terms; `screen-public-text` |
| L2 | **Voucher expiry:** is a minimum validity required, may unused value lapse, must it be refunded? | The centre sets validity including none; the PDF states only the date; no copy on what happens after | PDF copy; product validation |
| L3 | **Pass expiry and refund of unused uses:** may unused uses lapse, must a closure extend them? | They lapse by the printed date; closures change nothing automatically; staff can void | `Pass.validUntil`, a later extension route |
| L4 | **Membership cancellation** during a paid period; is manual renewal outside auto-renew rules? | No cancellation by the customer; staff void with an amount; no auto-renewal | Void route |
| L5 | **A kept use on a late cancellation:** is forfeiting a whole use a fair term when the fee tier is lower? | Shown before confirming, as the preview's line; must be in the centre's terms | `endedTenders`, terms |
| L6 | **Bearer vouchers and AML limits, consumer protection** on the voucher's face: required wording? Cash-out rule? | No cash-out except a staff void; centre's name and date printed | PDF `templateVersion` |
| L7 | **Retention** of membership and pass history after anonymisation. | Kept anonymous, as ledger rows | Personal-data map |

## Card update for `/wiki-sync`

- **Status:** Discovery → In progress when `/team-lead` locks the plan; link the LOCKED plan doc.
- **Mockup anchors:** add G-V1–G-V14 once drawn.
- **API surface:** replace the indicative list with §7. `GET /products` is admin; customers read `/me/products`; `GET /me/entitlements` is `/me/holdings`; `POST /vouchers/redeem` is `/codes/check` plus the checkout's fields; `/admin/*` prefixes are replaced.
- **Domain rules:** add §17 calls 1, 3, 4, 5, 6.
- **ADRs affecting this feature:** drafts A–G once landed, plus ADR-0005, ADR-0010, ADR-0034, ADR-0046, ADR-0057, ADR-0060, ADR-0064.
- **Binding invariants:**
  - Remaining uses and remaining value are sums of entries, and never go past zero.
  - A holding is unique per order line; fulfilment never posts twice and never without its order.
  - A voucher's code exists only in its PDF; it never reaches a column, log, audit value, snapshot or export.
  - Every route taking a code goes through the gate; failures commit on their own.
  - Nothing is posted for a tender before the money arrives; a live gateway payment reserves by columns only.
  - A reversal reads the booking's entries.
  - `RefundsService` never sees pass money; voucher money returns to the voucher, or to credit if expired, never as cash.
  - Sold items keep their terms; products archive.
- **Seed lines:** as §12, replacing the card's list.
- **Deviations D1–D7 and gap drawings G-V1–G-V14:** as §13.
- **Open questions:** `VAT` line on the card goes; it is §19.1. **Also on `customer-booking`:** the horizon is enforced on a hold. **On `data-migration`:** §7.2's check gains pass value; §7.6's question is closed by §9.5. **On `customer-data-gdpr`:** §7.1's binding discharged, plus a `pass` blocker. **On `pricing`:** §6.5 filled.
- **Notes:** the ERD `CodeAttempt`, `Product.validityDays`, `ProductStatus.draft` and `PassUse.actorAccountId` are replaced as §6.3.
