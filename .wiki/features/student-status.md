# Student status

**Slug:** `student-status`
**Release:** R1 (P1)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit
**LOCKED plan:** none; delivered as a follow-up to [[customers]], which built the desk verification.
**Testing guide:** [docs/testing-guide.md](../../docs/testing-guide.md) (profile item)

## Spec refs

- §4.13 — Student status (STU)
- Requirement IDs: `STU-1`, `STU-2`
- Out of scope for R1: `STU-3` (P9, online ISIC verification through GTS Alive)
- Related: `PRC-3` (group until a date), `CHK-0` (unverified / expired claim needs the desk), `NOT-2` (expiry e-mail, P2)

## Mockup anchors

- [`screen-reception-customer-card`](../../docs/html/files/mockups.html#screen-reception-customer-card) — verify student dialog (the expiry)
- [`screen-account-profile`](../../docs/html/files/mockups.html#screen-account-profile) — student status and expiry shown to the customer
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## Binding invariants

- STU-1: verified once at the desk through the desk-verified `document` group; nobody asks again until the expiry. There is no student flag: the rule follows the group.
- XC-14: only the expiry is stored, no card photo, type or number (ERD Choice 70).
- PRC-3: student status is membership of the Studenti group until the expiry.
- XC-16: marking status is a staff action on personal data, audited (ADM-5).
- STU-2: the customer reads it from `GET /me`, `profile.documentStatuses`, for their own profile at this centre; the web computes "expiring soon" from `validUntil` on the centre's calendar.
- The expiry reminder is an idempotent outbox row per membership and date (`api/src/customer/cron/student-status-expiry.task.ts`). A later or open-ended row gets no reminder for the old date. Sending belongs to [[notifications]], whose source must re-check at send time that the membership is live and the date unchanged.

## Dependencies

- [[customers]] — the customer card where reception verifies
- [[pricing]] — the Studenti group and its prices
- [[platform-foundation]] — tenancy, audit

## Open questions

- **GTS Alive (ISIC) verification API terms**

## ADRs affecting this feature

- None of its own; see ADR-0061 (personal-data views) and ADR-0063 (customer audit values).

## Seed data requirements

- Eva Svobodová: ISIC verified until 31. 12. 2026 → student price, check-in needs no desk action (STU-1, CHK-0)
- "Vojtěch Beneš" (`api/prisma/seed/check-in.seed.ts`): student status expired 30 days ago → Všichni price, check-in flags "verify student" (STU-1, CHK-0)
- "Lucie Králová" (`api/prisma/seed/student-status.seed.ts`): status ending in 14 days → reminder row (STU-2)
- A customer claiming student at booking without verification → flagged at check-in (CHK-0)
- Seed users: `reception` (verifies), `customer` (sees status); role model from [[accounts-sign-in]]

## Notes

- **Why the 3-day catch-up:** the task queues ends at today + 11 to today + 14, so one missed run doesn't lose the e-mail. A status verified with 11–13 days left therefore gets a reminder straight away; `CATCH_UP_DAYS` set to 0 removes this.
- The profile caption reads "ceny pro tuto skupinu platí automaticky", because the row shows the group's real name; the expiring and expired captions are not drawn.
- No login account has an expired status, so that state is covered by component tests and a simulated view, not real data.

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
