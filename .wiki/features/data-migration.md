# Data migration

**Slug:** `data-migration`
**Release:** R1 (P3)
**Status:** Implementation
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit
**LOCKED plan:** [2026-10-31-data-migration.md](../../docs/superpowers/plans/2026-10-31-data-migration.md)
**Design:** [2026-10-31-data-migration-design.md](../../docs/superpowers/specs/2026-10-31-data-migration-design.md) (coverage §14, amendments to other designs §15.3, owner's decisions §16, drawings §18)
**Risk:** high

## Spec refs

- `XC-27`, with `XC-6`, `XC-20`, `GDPR-1`–`GDPR-4`
- Also touches `XC-2`, `XC-7`, `XC-10`, `XC-14`, `XC-16`, `XC-17`, `XC-25`, `XC-26`, `AUTH-5`, `CUS-4`, `PLT-3`

## Mockup anchors

- [`screen-centre-suspended`](../../docs/html/files/mockups.html#screen-centre-suspended), [`screen-platform-centres`](../../docs/html/files/mockups.html#screen-platform-centres), [`screen-reception-customer-card`](../../docs/html/files/mockups.html#screen-reception-customer-card); G-M1–G-M6 once drawn.
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## Binding invariants

- A batch writes one centre, under forced RLS, with no BYPASSRLS.
- The importer never reaches the outbox or Keycloak, and commits only to a non-active centre.
- Every booking gets a participant; every profile a `self` person.
- Past money never becomes a ledger entry or a `Payment`.
- Every row of open money loads or blocks; none is skipped silently, and every tenant table is classified in `IMPORT_COVERAGE`.
- The report and logs hold no personal values.
- An erased person does not come back; undo ends at go-live.

## Owner decisions (delegated, 2026-10-31; design §16)

- `CentreStatus.prelive` is added.
- Tombstones and dated marketing consents proceed, flagged for the lawyer before the first live migration; the one-line fallbacks are written.
- Old inactive people are imported, and anonymised by the first night's job, with the count on the report and the centre told beforehand.

## Handoffs (nothing blocks the build)

- Lawyer: §16 item 2. Processing contract (spec §11 item 10) now blocks the first migration too. First real file and the channel for it (§22). Hosting: `bts_import` per plan P3, `IMPORT_TOMBSTONE_KEY`, `IMPORT_STORE_DIR`, the daily `import-purge`, a deploy freeze during a commit, `ImportFileStore` on object storage.

## Other cards

- `payments`, `credit` and `passes-memberships-vouchers` each carry "import step required (design §7.7)". Credit's `credit_balances` posts `occurredAt = as_of` (credit design §8.5). `customer-data-gdpr` carries §15.3. Passes' V12 blocks this card's rehearsal.

## Dependencies

- [[payments]], [[credit]], [[passes-memberships-vouchers]], [[customer-data-gdpr]], [[customers]], [[platform-administration]]

## Open questions

- Design §22. Running items: "Money cards in progress (2026-10-31)" in [open-questions.md](../open-questions.md).

## ADRs affecting this feature

- ADR-0112, ADR-0113, ADR-0114, ADR-0115, ADR-0116, ADR-0117, ADR-0118, ADR-0119, ADR-0120; also ADR-0005, ADR-0007, ADR-0008, ADR-0010, ADR-0033, ADR-0034, ADR-0059.

## Notes

- `FormatFile.file` has no extension; `IMPORT_COVERAGE` rows gain `alsoFiles` for files that only add to a table (plan notes, I2).

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
