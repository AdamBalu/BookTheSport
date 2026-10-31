# Customer search and customer card

**Slug:** `customers`
**Release:** R1 (P1)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit
**LOCKED plan:** [2026-10-30-customers.md](../../docs/superpowers/plans/2026-10-30-customers.md)
**Design:** [2026-10-30-customers-design.md](../../docs/superpowers/specs/2026-10-30-customers-design.md)
**Testing guide:** [docs/testing-guide.md](../../docs/testing-guide.md) ("Customers at the desk")

## Spec refs

- §4.7 — Customer search and customer card (CUS)
- Requirement IDs: `CUS-1`–`CUS-7`
- Related: `XC-16` (logged views), `XC-20` (support access), `NFR-1` (search p95 < 300 ms), `AUTH-5` (walk-in profiles)

## Mockup anchors

- [`screen-reception-customer-search`](../../docs/html/files/mockups.html#screen-reception-customer-search) — one search box, ranked floating results
- [`screen-reception-customer-card`](../../docs/html/files/mockups.html#screen-reception-customer-card) — everything reception checks, all actions
- [`screen-admin-customers`](../../docs/html/files/mockups.html#screen-admin-customers) — full filtered list, merge duplicates
- [`screen-admin-support-access`](../../docs/html/files/mockups.html#screen-admin-support-access) — approve, decline and revoke support access
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## Binding invariants

- Customer search runs only through `app_customer_search`, whose results are re-read under RLS; no query text in URLs.
- Live profile = not merged (GDPR adds not anonymised); every lookup by e-mail, phone or account filters it.
- An account profile is never merged away; a merge moves ownership and never updates append-only rows; every desk write takes the shared `CustomerProfileLock`.
- Memberships are granted only through `GroupMembershipsService`.
- The staff block is checked by `OnlineStandingService` on every online path and on no desk path; the reason never reaches the customer.
- Every card open (coalesced per 5 minutes) and every support read writes `PersonalDataAccess`; customer audit entries hold no personal values.
- Support reads only on the four pinned routes, with an active grant and 2FA.
- Enter in the search acts only on results of the text as typed, so a fast typist or a scanner never opens the previous query's customer.

## Dependencies

- [[accounts-sign-in]] — customer profiles, walk-in profiles
- [[customer-booking]] — bookings, unpaid items, no-show counts shown on the card
- [[platform-foundation]] — tenancy, view logging

## Open questions

- See `.wiki/open-questions.md`, "Customers web follow-ups" and "Customers follow-ups".

## ADRs affecting this feature

- [ADR-0008](../decisions-archive.md#adr-0008--profiles-are-claimed-automatically-only-by-a-verified-e-mail) — profile claims; the phone-match claim is a desk merge
- ADR-0016, ADR-0028, ADR-0030 — access, audit log, platform console
- [ADR-0059](../decisions.md#adr-0059--customer-search-through-a-tenant-scoped-definer-function)–[ADR-0065](../decisions.md#adr-0065--dev-realm-customer-block-and-duplicate-test-users) — search, merge, views, support access, audit values, staff block, test users

## Regression specs

`e2e/web/specs/customer-search.spec.ts`, `customer-card.spec.ts`, `customers-list.spec.ts`, `support-access.spec.ts`; helper `e2e/web/support/customers.ts`.

## Seed data requirements

- 50 000 synthetic customers at Jih for the NFR-1 performance check (generated, not hand-written) (CUS-1)
- 14 customers named "Novák / Nováková" incl. "Jiří Novák" with diacritics; query `novak` returns at most a handful ranked, total "14", prompt to refine (CUS-1, CUS-6)
- Exact phone `+420 777 123 456` ranks first; a customer with a booking today ranks above recent visitors (CUS-6)
- "Eva Svobodová" card: Studenti until 31. 12. 2026, Členové permanent, 1 booking today, 2 upcoming, unpaid 150 CZK, 2 late cancellations, BKG-7 block, note "Preferuje kurt 6" (CUS-2); her credit and pass come with their own cards
- Duplicate pair "Tomáš Černý" (walk-in, phone only) and "Tomas Cerny" (online, same phone, e-mail) → merge keeps bookings and ledger of both (CUS-4)
- "Petr Dvořák" blocked at Jih by `centre-admin` with reason "Opakované neplacení": online booking and purchase at Jih refused, reception can still book him at the desk, his profile at another centre is not blocked; block and unblock are audited (CUS-7)
- Opening Eva's card as `reception` writes one audit entry with who and when (CUS-5)
- Seed users: `reception` and `centre-admin` at Jih; role model from [[accounts-sign-in]]

## Notes

- From accounts-sign-in: the api `POST /customers/walk-in` exists; this card adds the "Nový zákazník" UI in pickers and search, and the phone-match claim confirmation, which is the CUS-4 merge of the desk profile into the account profile (ADR-0008). Converting `emailNormalized` to a partial unique (excluding merged and anonymised) belongs here or to GDPR.

- From platform-administration: XC-20 support access lands here. A centre admin issues a `SupportGrant` to one platform admin for at most 72 h, revocable; support-readable customer read routes declare it explicitly, mutations stay staff-only, and every read writes `PersonalDataAccess` (kind `support_view`, with the grant id). Seed: 404 without a grant, allowed and logged with one, 404 after expiry. Needs a gap mockup for the grant screen.

- The accounts-sign-in note (claim confirmation, partial unique) and the platform-administration XC-20 note above are answered by this card (ADR-0060, ADR-0062).

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
