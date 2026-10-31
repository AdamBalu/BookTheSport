# Notifications

**Slug:** `notifications`
**Release:** R1 (P1)
**Status:** Done
**Owner agents:** software-architect, api-dev
**Fidelity:** inherit
**LOCKED plan:** [2026-10-31-notifications.md](../../docs/superpowers/plans/2026-10-31-notifications.md)
**Design:** [2026-10-31-notifications-design.md](../../docs/superpowers/specs/2026-10-31-notifications-design.md) (API §4, seed §9, deviations D1–D3 and gap drawings G-N1–G-N5 §10)

## Spec refs

- §4.14 — Notifications (NOT)
- Requirement IDs: `NOT-1`, `NOT-3`; `NOT-2` kinds arrive with their cards (payments, credit, passes; the student status e-mail shipped here)
- Out of scope for R1: `NOT-4` (P4, SMS, newsletters)
- Related: `TEN-5`, `BKG-16`, `RES-7`, `CRD-5`, `MEM-2`, `STU-2`, `NFR-7`

## Mockup anchors

- [`screen-email-confirmation`](../../docs/html/files/mockups.html#screen-email-confirmation) — confirmation with QR and `.ics`
- [`screen-email-notice`](../../docs/html/files/mockups.html#screen-email-notice) — the notice layout of every other e-mail
- [`screen-admin-booking-rules`](../../docs/html/files/mockups.html#screen-admin-booking-rules) — reminder card (G-N1)
- [`screen-account-profile`](../../docs/html/files/mockups.html#screen-account-profile) — Upozornění (G-N2)
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## Binding invariants

- A row holds ids, instants and amounts only; address, language after a merge, and look are read at send time.
- Every cause writes its row in its own transaction with `outboxRow` and `skipDuplicates`.
- SMTP never inside a transaction; every step in `TenantDb.run`.
- Every attempt re-checks truth; a false or 48 h old e-mail is skipped, never sent.
- No address, subject, token or mail-server message in any log or column.
- Every string in cs and en, gender-neutral, no customer name, promising only what the system does.
- Copy may promise an e-mail only when a writer and a source for it exist. A row of a kind with no source ends `failed` / `no_source`, and that is final.
- A watch gets at most one e-mail per 15 minutes; one inside the limit is deferred (`MailDeferred`), not dropped, and its truth is read again at that send.
- `SEQUENCE` in the `.ics` is the booking's highest order line revision (`icsSequenceOf`), not `booking.version`.
- `customer-anonymise` stays out of `api/scripts/notifications-loop.mjs`: the loop runs on the shared database and an erasure is final.

## Device handoffs

- None native. Real delivery needs the sender domain and production SMTP; see the first-live list in [open-questions.md](../open-questions.md). Mail apps show the system font (no web font is loaded), and only Mailpit has been used to look at the mails.

## Dependencies

- [[customer-booking]], [[centre-look]], [[platform-foundation]]

## Open questions

- See "Closing notes for the P1 cards (2026-10-31)" in [open-questions.md](../open-questions.md). QE closed this card with the reset e-mail's language open (NOT-3).

## ADRs affecting this feature

- ADR-0075, ADR-0076, ADR-0077; also ADR-0010, ADR-0033, ADR-0038, ADR-0057, ADR-0060, ADR-0064.

## Regression specs

- `e2e/web/specs/notifications-delivery.spec.ts`, `e2e/web/specs/notifications-keycloak.spec.ts`, `e2e/web/specs/notifications-kinds.spec.ts`, `e2e/web/specs/notifications-look.spec.ts`, `e2e/web/specs/notifications-settings.spec.ts`; helper `e2e/web/support/mailpit.ts`.

## Seed data requirements

- `api/prisma/seed/notifications.seed.ts`, design §9. The order is seed, then loop: the seed closes older rows and marks other bookings' reminders, so a first run cannot flood Mailpit.

## Notes

- The student status e-mail's truth rule also ends `stale` when a later membership of the same status exists, matching the sweep, which treats only a status's latest end as its end.
- The reset e-mail says "Pokud žádost nepochází od vás, e-mail ignorujte." (gender-neutral copy wins over design §2.7).
- G-N1 reads "Připomenout před začátkem" with "24 h" (owner); the mockup keeps the older words.

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
