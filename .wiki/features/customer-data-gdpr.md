# Customer data (GDPR)

**Slug:** `customer-data-gdpr`
**Release:** R1 (P1)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit
**LOCKED plan:** [2026-10-31-customer-data-gdpr.md](../../docs/superpowers/plans/2026-10-31-customer-data-gdpr.md)
**Design:** [2026-10-31-customer-data-gdpr-design.md](../../docs/superpowers/specs/2026-10-31-customer-data-gdpr-design.md) (API §4.1, legal checks §2.7, seed §9, deviations D1–D5 and gap drawings G-D1–G-D5 §10)

## Spec refs

- §4.15 — Customer data (GDPR)
- Requirement IDs: `GDPR-1`–`GDPR-4`
- Cross-cutting: `XC-14`, `XC-16`, `XC-17`
- Related: §2.2 Export permission, `NFR-11`

## Mockup anchors

- [`screen-account-profile`](../../docs/html/files/mockups.html#screen-account-profile) — download my data, delete account (this centre / everywhere), consents
- [`screen-admin-customers`](../../docs/html/files/mockups.html#screen-admin-customers) — staff export with the Export permission
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## Binding invariants

- An erasure changes no money row, booking status or `version`.
- `anonymisedAt` and `deletedAt` move together, and contacts are null under a CHECK.
- Every table holding or naming personal data is in `PERSONAL_DATA_MAP`; a catalog spec and a canary scan fail otherwise.
- Keycloak users are deleted only by `KeycloakUserEraser`; a platform admin never.
- A subject in erasure cannot sync.
- No customer's account id remains on a row of an anonymised profile.
- A centre is never reactivated with resurrected people: `assertErasuresReapplied` refuses until the restore's re-apply has completed (ADR-0089).
- Nothing tells centre staff about another centre: the staff preview and answer carry no login outcome.
- `customer-anonymise` and `account-erasure-finish` never run on the shared database or the live copy; both stay out of the dev loop.
- Copy promises only what the system does, gender-neutral. The earlier "no online payment, no credit" wording falls as payments and credit land.
- A re-import must respect erasures (data-migration design §15.3, ADR-0118).

## Device handoffs

- None native. QE did not run this card at 768 and 1024 px.

## Dependencies

- [[customers]], [[accounts-sign-in]], [[platform-foundation]]

## Open questions

- See "Closing notes for the P1 cards (2026-10-31)" and the first-live list in [open-questions.md](../open-questions.md): legal checks §2.7, processing contract.

## ADRs affecting this feature

- ADR-0084, ADR-0085, ADR-0086, ADR-0087, ADR-0088, ADR-0089, ADR-0090; also ADR-0010, ADR-0018, ADR-0034, ADR-0049, ADR-0059, ADR-0060, ADR-0061, ADR-0063.

## Regression specs

- `e2e/web/specs/customer-data.spec.ts`; helper `e2e/web/support/customer-data.ts`. Needs a throwaway database (`E2E_PG_DATABASE`); `E2E_REAUTH_WAIT=1` waits the real 15 minutes.

## Seed data requirements

- `api/prisma/seed/customer-data.seed.ts`, design §9, with `test-customer-erase` (Erika Mazalová). A rerun restores erased seeded people (`restoreErasedProfile`), so nothing else seeded may be backdated: only Karel and Marie are. "Delete everywhere" runs on a fresh user, never a `test-*` one.

## Notes

- `POST /customers/export` holds one 30 s tenant transaction, because the file and its log stay one transaction; 50 000 profiles took about 16 s.
- `CustomerErasure` entries outlive a reseed by design: a restore on that database erases the same seeded people again.
- A debt on an anonymised card is read-only; settling by order must still work on an anonymised profile (now payments' rule).
- Restore asks Keycloak about the archive's missing accounts before pass 2, so a person who came back with the same e-mail cannot block the restore.

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
