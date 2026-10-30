# Customer search and customer card

**Slug:** `customers`
**Release:** R1 (P1)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.7 — Customer search and customer card (CUS)
- Requirement IDs: `CUS-1`–`CUS-7`
- Related: `XC-16` (logged views), `NFR-1` (search p95 < 300 ms), `AUTH-5` (walk-in profiles)

## Mockup anchors

- [`screen-reception-customer-search`](../../docs/html/files/mockups.html#screen-reception-customer-search) — one search box, ranked dropdown results (CUS-1, CUS-6)
- [`screen-reception-customer-card`](../../docs/html/files/mockups.html#screen-reception-customer-card) — everything reception checks, all actions (CUS-2, CUS-3)
- [`screen-admin-customers`](../../docs/html/files/mockups.html#screen-admin-customers) — full filtered list, merge duplicates (CUS-4)
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `GET /customers/search?q=` — ranked top results + total count (CUS-1, CUS-6)
- `GET /customers/:id/card` — the one-screen card; writes a view log entry (CUS-2, CUS-5)
- `GET /admin/customers?filter=` — full filtered list
- `POST /admin/customers/:id/merge` — merge a duplicate into this profile (CUS-4)
- `POST /customers/:id/notes` — staff notes

## Domain rules

- CUS-1 / NFR-1 — part of name ignoring diacritics and case, phone, e-mail, membership number or QR; p95 < 300 ms at 50 000 customers
- CUS-6 — a handful of ranked results (exact phone/card, booked today, recent visitors), total count, link to full list, "Nový zákazník" in pickers; results float, never push content
- CUS-5 / XC-16 — opening the card is a logged view of personal data
- XC-3 — a customer of another centre answers 404

## Dependencies

- [[accounts-sign-in]] — customer profiles, walk-in profiles
- [[customer-booking]] — bookings, unpaid items, no-show counts shown on the card
- [[platform-foundation]] — tenancy, view logging

## Open questions

- None open.

## ADRs affecting this feature

- [ADR-0008 — Profiles are claimed automatically only by a verified e-mail](../decisions.md#adr-0008--profiles-are-claimed-automatically-only-by-a-verified-e-mail) — duplicate detection and claim of walk-in profiles

## Seed data requirements

- 50 000 synthetic customers at Jih for the NFR-1 performance check (generated, not hand-written) (CUS-1)
- 14 customers named "Novák / Nováková" incl. "Jiří Novák" with diacritics; query `novak` returns at most a handful ranked, total "14", prompt to refine (CUS-1, CUS-6)
- Exact phone `+420 777 123 456` ranks first; a customer with a booking today ranks above recent visitors (CUS-6)
- "Eva Svobodová" card: Studenti until 31. 12. 2026, Členové permanent, credit 630 CZK, a pass 3 of 5 squash left, 1 booking today, 2 upcoming, unpaid 150 CZK, 2 late cancellations, BKG-7 block, note "Preferuje kurt 6" (CUS-2)
- Duplicate pair "Tomáš Černý" (walk-in, phone only) and "Tomas Cerny" (online, same phone, e-mail) → merge keeps bookings and ledger of both (CUS-4)
- "Petr Dvořák" blocked at Jih by `centre-admin` with reason "Opakované neplacení": online booking and purchase at Jih refused, reception can still book him at the desk, his profile at another centre is not blocked; block and unblock are audited (CUS-7)
- Opening Eva's card as `reception` writes one audit entry with who and when (CUS-5)
- Seed users: `reception` and `centre-admin` at Jih; role model from [[accounts-sign-in]]

## Notes

- From accounts-sign-in: the api `POST /customers/walk-in` exists; this card adds the "Nový zákazník" UI in pickers and search, and the phone-match claim confirmation, which is the CUS-4 merge of the desk profile into the account profile (ADR-0008). Converting `emailNormalized` to a partial unique (excluding merged and anonymised) belongs here or to GDPR.

- From platform-administration: XC-20 support access lands here. A centre admin issues a `SupportGrant` to one platform admin for at most 72 h, revocable; support-readable customer read routes declare it explicitly, mutations stay staff-only, and every read writes `PersonalDataAccess` (kind `support_view`, with the grant id). Seed: 404 without a grant, allowed and logged with one, 404 after expiry. Needs a gap mockup for the grant screen.

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
