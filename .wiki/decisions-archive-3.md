# Decisions archive 3

ADR-0072–ADR-0090, the five cards closed on 2026-10-31 (check-in, notifications, centre administration, benefit cards, customer data). They landed here directly, in the same sync, to keep [decisions.md](decisions.md) under 300 lines. ADR-0091–ADR-0111 (ledger, gateway, credit, passes) moved here verbatim on 2026-11-02. They are **in force** unless a later ADR supersedes them by id. Append-only like `decisions.md`; entries land only via `/wiki-sync`.

## ADR-0072 — Check-in lifecycle and desk reasons

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A centre's `checkInMode` (`when_needed` default, `off`, `everyone`) decides which ended bookings complete by themselves. One `CheckInReasonsService` over the `CHECK_IN_REASON_SOURCES` port (v1: payment through `SETTLEMENT`, documents through desk-verified document groups; benefit cards later) feeds the scanner, the arrivals list, the kiosk and the sweep. `checked_in` (desk or kiosk, version-checked, undoable the same day) is final; `completed` is written only by the `booking-complete` sweep (every 5 minutes, 48 h lookback, current mode) or `completeIfDone`, and a no-show may still follow it; nothing becomes a no-show automatically. Check-in writes one `Attendance` per participant per booking and day under the profile share lock, and the order's same-start sibling courts in the same action. Implements CHK-0–CHK-3, XC-25, BKG-10; closes the calendar §7.4 note; ERD Choices 66–68.
- **Landed:** benefit cards' source shipped, so `verify_benefit` is real (ADR-0081); `checkInCore` writes its rows in id order, because a desk and a kiosk taking one order's courts the other way round deadlocked (40P01).

## ADR-0073 — Self check-in through paired kiosk tokens

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** An entrance tablet is paired by a signed-in reception, which then signs out of Keycloak; the tablet keeps a 32-byte token, stored server-side as its sha256 (`CheckInKiosk`, unique per centre, at most 10 live, revoked by the centre admin, audited). `Access.kiosk()` accepts only `X-Kiosk-Token` (redacted in logs), only on `POST /self-check-in`, and never a bearer. A self check-in needs the toggle on, no desk reason, and the time before the end; it answers a first name and the courts only. Extends ADR-0016; ERD Choice 69.
- **Landed:** `kiosk-token.ts` lives in `api/src/auth/authorization/`, because `core-not-to-domain` forbids auth importing booking. `POST /self-check-in` is a manual tenant transaction with at most 3 attempts on `BOOKING_CHANGED`. The web adds no bearer to a request carrying `X-Kiosk-Token`, so a revoked tablet can sign nobody out.

## ADR-0074 — Camera QR scanning in the browser

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `qr-scanner@1.4.2` (native `BarcodeDetector` where present, a worker otherwise), loaded lazily by the shared `QrScanner` component, rear camera, secure contexts only; the regression specs feed Chromium's fake camera with a generated `.y4m` clip of a booking QR. Implements CHK-2 without hardware (spec §9 "no hardware").
- **Landed:** a wedge scanner reads through `useDeskScanner`, a capture-phase window listener, so a scan needs no focused field and its Enter reaches nothing. It reads a burst by key and by physical code, so a scanner set to a US layout works on a Czech one.

## ADR-0075 — E-mail delivery: at-least-once from the outbox, truth checked at send

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `NotificationOutbox` rows are written in their cause's transaction (ids, instants, amounts only). `NotificationsSendTask` (every minute, ADR-0057) claims per centre under `TenantDb.run` with `FOR UPDATE SKIP LOCKED`, sends outside any transaction, and settles. Every attempt re-reads address, language, look and whether the e-mail is still true; older than 48 h is skipped. A crash after the server's accept repeats one e-mail with the same `Message-ID`. Temporary failures back off over 5 attempts; a connection failure stops the run without burning attempts. Logs hold ids and outcome codes, never the mail server's message.
- **Landed:** a source may answer `MailDeferred`: a watch e-mail inside its 15-minute limit goes back to `pending` with `sendAfter`, uses no attempt, and its truth is read again at that send.
- **Why:** a confirmation must not be lost, retries must not state old facts, and nothing personal should sit in the queue or the logs.

## ADR-0076 — SMTP behind a port; one sending address

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `MAIL_SENDER` (`src/notifications/mail/mail-sender.port.ts`) has one binding, `SmtpMailSender`, the only nodemailer importer (depcruise `nodemailer-only-in-smtp-sender`). From is the centre's name at `MAIL_FROM_ADDRESS`; Reply-To is the centre's contact e-mail. Implements NOT-1, TEN-5 for our own e-mails.
- **Why:** no provider contract exists, and centres need no DNS work; a provider API or per-centre domains is a later binding.

## ADR-0077 — Notification sources

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `NOTIFICATION_SOURCES` (`src/notifications/notification-source.port.ts`): a module owning a kind supplies a source that injects nothing, takes the tenant `tx` and returns content or null. The notifications core imports no domain module (depcruise `notifications-core-generic`); only its cron root wires sources. Extends the ADR-0038 port pattern.
- **Why:** credit, student status and memberships add e-mails without touching the worker.

## ADR-0078 — Staff audit entries hold no personal values

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Staff invite, role, permission, deactivation, resend and 2FA reset entries carry ids, enums and booleans. Extends ADR-0063 to staff; closes the accounts-sign-in note.
- **Why:** the log is append-only, and a former employee is a person too.

## ADR-0079 — The audit log screen is one read over three append-only sources

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `AuditLogEntry`, staff `BookingEvent`, `PersonalDataAccess`; a mandatory window of at most 92 days; names resolved when read; categories by an exhaustive map; every staff mutation declared in a spec. Implements ADM-5, XC-16, XC-26.

## ADR-0080 — Lost authenticator reset

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** The centre admin (never on themselves or a platform admin), or the platform for a sole admin, removes OTP credentials, ends sessions and sends Keycloak's setup e-mail. Audited after success. Extends ADR-0017, ADR-0032.
- **Landed:** a failure after the OTP deletion answers 503 with no entry and the OTP stays deleted; the slot is released and a retry finishes the job. A disabled account answers 409 `STAFF_ACCOUNT_DISABLED` before any deletion.

## ADR-0081 — Benefit cards settle at check-in

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A benefit-card use records cards declared (checkout, or 0 when first shown at the desk) and cards confirmed, with `minutesPerCard` snapshotted at declaration. Lines stay at the full price at the customer's group rate, so fees need no special case (BKG-13). The confirmed `coveredMinor` is written only by the desk check-in action, reversed by its undo, and reaches money only through `SETTLEMENT` (interim: summed into `settled` and `settledByBooking`; ledger: `benefit_settlement`, Dr `benefit_provider` / Cr `order`). All figures come from the pure `card-coverage.ts`: pro rata over court time and surcharges, half-up once per booking, never add-ons. An order's cards are allocated once in court display order; each court then owns its share. `verify_benefit` replaces `unpaid` until confirmed; a self check-in cannot confirm. Staff mark no-shows. Implements BEN-2–BEN-4, XC-8, CHK-0; extends ADR-0053 and ADR-0052; ERD Choices 75–79.
- **Landed:** a court whose share of the cards is 0 gets no use row: it is an ordinary pay-later booking.

## ADR-0082 — The remainder follows the customer's own methods

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** With cards chosen, no remainder means `pay_later` by nature (`payLaterReason benefit_card`); a remainder takes the customer's ordinary `remainderMethods`, none meaning the confirmation is refused. A hold is refused only with no methods and no offers. Payments adds `gateway` in the one rule (`withCards`, `BookingCheckoutService`) and nothing else changes. Copy never promises online payment before then. Implements BEN-2, BKG-5; extends the customer-booking design §7.2.

## ADR-0083 — Benefit cards need check-in

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A provider cannot be enabled, and check-in cannot be turned off, while the other holds or a use is unconfirmed; checked under `ConfigScope.lock()` on both paths, with declarations on the shared lock. Clarifies ADR-0072.
- **Why:** under `off` the sweep would complete unverified bookings, and BEN-3 and BEN-4 would have no path.

## ADR-0084 — Anonymisation in place

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Survivor and merged duplicates in one transaction: contacts, links and preferences null; `customerNumber` replaced; the person's name set to a fixed label in the centre's language; `anonymisedAt` and `deletedAt` set together under a CHECK. Bookings, orders, attendance, benefit uses, consents, access rows and audit entries stay. Live = not merged and not anonymised; desk writes answer `CUSTOMER_ANONYMISED`; check-in may still resolve a past booking. Supersedes customers §7.4's plan for the search function and the e-mail unique.
- **Why:** every reader keeps working, and figures stay exact because no money row changes.

## ADR-0085 — One step per owner of personal data

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `PERSONAL_DATA_STEPS`, a fixed array like `PROFILE_MERGE_STEPS`, gives each owner blockers, export and erase. `PERSONAL_DATA_MAP` lists every table; a catalog spec fails on an unlisted one, and a canary spec scans every tenant table after an erasure.
- **Why:** new tables must not silently escape GDPR.

## ADR-0086 — The login's removal is a resumable state machine

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Requested → profiles erased → mirror stripped → Keycloak user deleted → erased → removed after 24 h, or kept as a nameless anchor when a deactivated membership holds it. `app_sync_user_account` refuses a subject in erasure. Only `KeycloakUserEraser` deletes users, after refusing a platform admin. An active staff membership or platform role keeps the login. `src/customer-data/` joins `src/staff/` and `src/identity/` as a reader of the Keycloak module under its own rule. Clarifies ADR-0017, ADR-0018, ADR-0049; closes "GDPR delete vs staff memberships".
- **Landed:** `resume` also holds an account with an active membership, logging `ACCOUNT_ERASURE_HELD`, because an invitation could slip in between the request and the check.

## ADR-0087 — `bts_customer_erasure`

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A NOLOGIN BYPASSRLS role owning `app_account_erasure_state` and `app_detach_customer_booking_events`, with column-level grants, provisioned before the migration. `booking_event` stays append-only for `bts_app`. Extends ADR-0010, ADR-0018, ADR-0059.

## ADR-0088 — Retention

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Money and history rows stay forever without personal data; documents printing a name stay until `Document.retainUntil`, then a sweep removes them. Legal periods are per country and confirmed by an accountant (design §2.7). Implements XC-17, GDPR-1.

## ADR-0089 — Erasures survive a restore

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `CustomerErasure` audit entries are re-applied after pass 2 while the centre is suspended; mirrors of deleted Keycloak users are removed; a failure fails the restore. A restore into an absent centre cannot re-apply later erasures. Extends ADR-0034.
- **Landed:** reactivation refuses with 409 `ERASURE_REAPPLY_FAILED` (`assertErasuresReapplied`) while the latest restore that changed data has not completed. Keycloak is asked about the archive's missing accounts before pass 2, not after, so a returning e-mail cannot fail every run.

## ADR-0090 — Dev realm: `test-customer-erase`

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Erika Mazalová, subject …109, profiles at jih and sever, password = username; `.wiki/dev-environment.md` lists it and `bts_customer_erasure`. Extends ADR-0020.

## ADR-0091 — The ledger binding

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `LedgerSettlement` replaces `InterimSettlement` (ADR-0053). Order-account entries carry due part and booking, allocated once at posting. System accounts are one row per centre, unversioned; owner accounts keep ADR-0005's check. Debt = positive rows per (part, booking) past due, except an unconfirmed benefit use; `OrderDuePart.amountMinor` is the plan; `OrderStatus.settled` is unused. A cancel or no-show writes down `T − settled-after-refund`. `bts_app` append-only; restore replaces orders and ledger together. Refines ADR-0005; closes the ADR-0053 interim.
- **Why:** payments §18.5 and every recorded contract hold under moves and sibling cancels, with no hot row.

## ADR-0092 — One gateway port; Comgate first

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** PAY-1's record. `PaymentGateway` is neutral; everything Comgate-specific and everything unverified is in `src/apis/comgate/`; hosted page with `ALL` and the wallet redirect methods; no card data anywhere. A fake gateway in the test tree stands in until a merchant account exists; `COMGATE_API_URL` is fixed in production. Implements PAY-1, PAY-6, XC-13; extends ADR-0001.
- **Why:** centres keep their contract, and nothing about Comgate leaks past one directory.

## ADR-0093 — Notifications are hints

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Order: IP allow-list by env, centre from the address, merchant and secret compared in constant time, event recorded, status API, then one transaction guarded by the `Payment` status. The status response decides, including amount and test flag. A failed step answers 503; a minutely reconcile makes lost or refused pushes harmless. Implements XC-9.

## ADR-0094 — Holds and money in flight

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Starting a payment extends the hold past the gateway's own expiry; a live payment freezes the draft; holds still expire by the clock; a stored `held` is honoured even when late; otherwise the money goes back whole. Extends ADR-0052.
- **Why:** the gateway's minimum is longer than the default hold, and late money must never produce a booking nobody re-checked.

## ADR-0095 — Refund lifecycle

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** One refund per payment; never sent in a business transaction; claim, then call; `accepted` means accepted; an ambiguous result is `needs_check` and never retried; failures reverse the ledger. Reason codes; a note only on the mutable row. Implements XC-11, PAY-3; clarifies ADR-0063.
- **Why:** Comgate offers no refund idempotency or status API.

## ADR-0096 — Billing documents

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Number in the cause's transaction; a snapshot in an immutable row; a stored PDF rendered once, mail after it; a receipt holds no name; an invoice keeps its buyer through anonymisation until `retainUntil` from a per-country table; test documents outside the series. Resolves GDPR §2.7 point 3; `Document` per ADR-0025.

## ADR-0097 — Gateway secrets and the live gate

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** AES-256-GCM with AAD and a keyring from the secret store, one decrypting service, write-only API; `PAYMENTS_LIVE_ALLOWED` off until XC-23's review. Implements XC-18, XC-23.

## ADR-0098 — Dev stack: a fake Comgate

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `npm run fake:comgate`, port 8091; `COMGATE_NOTIFY_IPS` holds loopback in dev only. Extends ADR-0020.

## ADR-0099 — Credit spending is a tender

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A credit draw is a `Payment` with `Tender.credit`, posted as `credit_spend`; the receipt, parts, replay and refund walk are the existing ones. Credit money always returns to credit. Amends the ERD's `Payment` as "one sum by one tender". Refines ADR-0005 and the payments §2.4 model.
- **Why:** a second path for the same facts would drift.

## ADR-0100 — Top-ups and payouts are orders

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A top-up is an order with a `credit_top_up` line, charged only when the money arrives, charge before allocation. A payout is a `credit_payout` order with a `Refund`, reason `credit_payout`. Implements ERD Choice 4.
- **Why:** documents, daily summary and audit need nothing new.

## ADR-0101 — Reservation by a live payment

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `Payment.creditReservedMinor` counts against `creditAvailable` while the payment is live; nothing is posted until `PAID`; a shortfall returns the whole payment. Extends the hold rule (ADR-0094).
- **Why:** no exit path can forget a release.

## ADR-0102 — Credit expiry

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Off by default; one date per customer from a composite anchor (played or future booking, check-in, credit movement); the warning must be sent at least 30 days earlier for the current date; posted to `credit_breakage`; restorable once, whole, by a centre admin. Implements CRD-5; extends ADR-0057.
- **Why:** the promise on the wallet is the rule, whatever the settings do.

## ADR-0103 — Erasure does not move credit

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A positive balance blocks self-service; an admin's acceptance leaves it as an anonymous figure; the nightly job skips such a profile; expiry skips an anonymised one. Refines GDPR §2.3.1, §7.1 and payments §7.4.
- **Why:** nobody should lose money because of a data job, and money must not move silently.

## ADR-0104 — Test credit ends at the live switch

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A test-mode top-up posts real entries; going live reverses what is unspent, in the switch's transaction. Extends payments P9 and ADR-0097.
- **Why:** a test payment must never pay for a live booking.

## ADR-0105 — Products and holdings

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** One `Product` table with kinds; what a customer holds copies its terms at sale; products archive, never delete; a sale's holding is unique per order line, so fulfilment is exactly-once and never posts without its cause. Refines ERD Choices 8, 9; implements XC-26.
- **Why:** one catalogue and one sale flow, with no way to deliver twice.

## ADR-0106 — Pass and voucher value in the ledger

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Owner accounts with `version`, never past zero by the widened trigger. A pass-covered booking settles its order in full and earns the use's value; the difference goes to revenue. A voucher redeems value one to one. Reversals read the booking's entries. Extends ADR-0005, ADR-0091.
- **Why:** XC-10, with every reader of `settled` unchanged.

## ADR-0107 — Checkout tender order

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Discount, then a covering method, voucher, credit, remainder; a `none` remainder; a redemption is a `Payment`; nothing posted until the money arrives, and a live gateway payment reserves by columns that stop counting when it stops being live. Extends ADR-0094 and credit's reservation (ADR-0101).
- **Why:** one mechanism for all tenders, and an expired hold still posts nothing.

## ADR-0108 — Ending a booking paid with uses or a voucher

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Any fee keeps uses; no fee returns them. Voucher money is in the refund walk, returning to the voucher, or to credit if expired, never as cash. `RefundsService` never sees pass money. Refines payments §2.7.
- **Why:** whole uses, no debt for a prepaid customer, and a one-sentence rule on the preview.

## ADR-0109 — Voucher codes and guessing

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** The code is born with its PDF; only a hash and last 4 persist; one gate for every route taking a code; failures commit in their own transaction; limits per profile and address. Implements VOU-3; keeps ERD Choice 12.
- **Why:** a leaked database leaks no spendable money, and the limit survives rollbacks.

## ADR-0110 — Membership grants through a group

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `joinRule membership`; one group row per period, contiguous on early renewal; horizon is the later of the activity's and the membership's, capped by its end; free time is a value-0 pass; manual renewal with a 7-day reminder. Implements MEM-1, MEM-2; refines Choices 9, 37.
- **Why:** prices, pay-later and limits already read memberships.

## ADR-0111 — Discount rules are a price, not a tender

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A `discount` line in the engine's reserved stage, in the fingerprint and the total; one code per order; a move keeps the rule whatever its validity now. Implements VOU-2, pricing §6.5.
- **Why:** PRC-7 and fees need no special case.
