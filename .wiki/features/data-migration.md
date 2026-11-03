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

- [`screen-centre-suspended`](../../docs/html/files/mockups.html#screen-centre-suspended), [`screen-platform-centres`](../../docs/html/files/mockups.html#screen-platform-centres), [`screen-reception-customer-card`](../../docs/html/files/mockups.html#screen-reception-customer-card); G-M1–G-M6 drawn; G-V15 (imported vouchers) under the customers list.
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## Binding invariants

- A batch writes one centre, under forced RLS, with no BYPASSRLS.
- The importer never reaches the outbox or Keycloak, and commits only to a non-active centre.
- Every booking gets a participant; every profile a `self` person.
- Past money never becomes a ledger entry or a `Payment`.
- Every row of open money loads or blocks; none is skipped silently, and every tenant table is classified in `IMPORT_COVERAGE`.
- The report and logs hold no personal values.
- An erased person does not come back; undo ends at go-live.
- A changed customer or activity on a booking we hold blocks (`BOOKING_PARTY_CHANGED`); the way out is the old row cancelled and a new row under a new id. A preset never merges rows (ADR-0136).
- Two one-way doors: `golive`, and the gateway's switch, behind which `revert` refuses (ADR-0142).
- A repeat load posts only a delta read from the ledger; a reversal of an opening is never `opening_balance` (ADR-0153, ADR-0154).
- An imported holding ends with a void, never a refund (ADR-0154). Imported products land archived; discount codes land live.
- A voucher code reaches no staged row in plain text, and its hash is keyed (ADR-0155). A group row is managed by a membership when `membership_id` is set.
- `verify`'s `bookings_overpaid` must be 0.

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

- Design §22. Running items: "Money cards in progress (2026-10-31)", "Import and restores (2026-11-02)" and "Data migration, built (2026-11-03)" in [open-questions.md](../open-questions.md).

## ADRs affecting this feature

- ADR-0112, ADR-0113, ADR-0114, ADR-0115, ADR-0116, ADR-0117, ADR-0118, ADR-0119, ADR-0120 (in decisions-archive-4.md), ADR-0136, ADR-0139, ADR-0140, ADR-0141, ADR-0142, ADR-0143, ADR-0149, ADR-0152, ADR-0153, ADR-0154, ADR-0155, ADR-0157, ADR-0158; also ADR-0126, ADR-0005, ADR-0007, ADR-0008, ADR-0010, ADR-0033, ADR-0034, ADR-0059.

## Notes

- Status 2026-11-03: built. Performance gate G1 closed (every design §11 budget met at 500 000 bookings; the measured table is in §11, times per step in the runbook). QE2 green, through the CLI on a test stack. Left: R1, the rehearsal, which needs a test environment.
- Review L3, open for this card: an erasure between `stage` and `commit` takes the person's staged document row, so `closing` can miss the highest printed number; `bts_app` can neither read nor keep it (plan P4), and the runbook tells the operator what to compare at `REPORT_STALE`. Since ADR-0157 a later issue skips a held number. Decide whether the residual is acceptable.
- Operator's guide: `docs/import/runbook.md`.
- `FormatFile.file` has no extension; `IMPORT_COVERAGE` rows gain `alsoFiles` for files that only add to a table (plan notes, I2).

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
