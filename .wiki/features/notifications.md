# Notifications

**Slug:** `notifications`
**Release:** R1 (P1)
**Status:** Discovery
**Owner agents:** software-architect, api-dev
**Fidelity:** inherit

## Spec refs

- §4.14 — Notifications (NOT)
- Requirement IDs: `NOT-1`, `NOT-3`; later phase within R1: `NOT-2` (P2)
- Out of scope for R1: `NOT-4` (P4, SMS, newsletters)
- Related: `TEN-5` (branded e-mails, P2), `BKG-16` (watch e-mails), `RES-7` (closure e-mails), `CRD-5`, `MEM-2`, `STU-2`, `NFR-7`

## Mockup anchors

- No screens — e-mails reuse the centre look (TEN-5), one source of design values with the web app
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- No public endpoints; an internal outbox written in the same transaction as the event, sent by a worker
- `PUT /admin/settings/notifications` — reminder lead time (default 24 h) (NOT-1)
- `GET /dev/mail` (dev only) — captured mails for verification

## Domain rules

- NOT-1 — confirmation with QR and `.ics`, reminder, cancellation, moved, expired unpaid, sign-up, password reset
- NOT-2 — receipts, refunds, credit expiry warnings, student status expiry
- NOT-3 / NFR-7 — every e-mail in the customer's language (cs, en)
- XC-19 — centre-written text in e-mails escaped
- NFR-11 — no personal data or secrets in send logs

## Dependencies

- [[customer-booking]] — booking events
- [[centre-look]] — branding values (TEN-5)
- [[platform-foundation]] — outbox, i18n

## Open questions

- **Hosting and the secret store per environment**

## ADRs affecting this feature

- None.

## Seed data requirements

- A local mail catcher in the dev stack receives every e-mail (NFR-12)
- Eva (language cs) and "John Smith" (language en) each with a booking tomorrow 18:00 → confirmation and reminder 24 h before in their languages (NOT-1, NOT-3)
- One booking cancelled, one moved by reception, one held booking expired unpaid → one e-mail each (NOT-1)
- A closure over 2 bookings → 2 affected-customer e-mails (RES-7)
- Jih branded (dark green) and Sever branded (yellow) confirmations (TEN-5)
- Seed users: `customer` ×2 (cs, en), `reception`; role model from [[accounts-sign-in]]

## Notes

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
