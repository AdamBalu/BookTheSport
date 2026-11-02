# Data Migration Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A centre leaves its old system on a Saturday night and opens on ours on Sunday morning with its customers, credit, passes, debts and bookings, every total agreeing with the old system. Nobody gets an e-mail because of the move. Customers sign up later with the same e-mail and find their profile. If it goes wrong before opening, the centre goes back to where it was.

**Architecture:** see the design. In short:
- A platform-operator CLI in the api image: `adapt`, `stage`, `check`, `commit`, `verify`, `revert`, `golive`. No route accepts an import.
- `src/import/format/` declares every file once; validator, templates and field guide come from it. A mapping profile turns a messy source into that format, and nothing past `adapt` knows a source's columns.
- One generic table `import_staging.row`, outside the ERD and the snapshots. `check` writes a report that holds no personal values.
- `commit` takes a `pre_import` snapshot, then runs `IMPORT_STEPS` in resumable chunks of set-based SQL under `bts_import` (forced RLS, no BYPASSRLS). Undo is restoring that snapshot, until go-live.
- `CentreStatus.prelive`: this centre's staff get in, customers don't, and every job skips it.
- The ledger holds what is open at cutover. The past goes to `ImportedPayment`, never to `Payment`.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite, Keycloak 26, React 19, MUI 9, csv-parse, iconv-lite, exceljs (all three new).

**Spec:** `docs/superpowers/specs/2026-10-31-data-migration-design.md`. It is binding and cited as §N, including its owner decisions (`prelive`, tombstones and dated consents flagged for the lawyer, inactive people imported and anonymised by the first night's job). This plan renumbers §19's tasks so the ones that wait stand apart, and resolves the mismatches below. §17's tests and §20's cases still apply where this plan doesn't say otherwise.
- Spec IDs: XC-27, with XC-2, XC-6, XC-7, XC-10, XC-14, XC-16, XC-17, XC-20, XC-25, XC-26, AUTH-5, CUS-4, GDPR-1–4, PLT-3.
- Mockups: `screen-centre-suspended`, `screen-platform-centres`, `screen-reception-customer-card`, plus the gaps G-M1–G-M6 (§18), **none of which is drawn yet** (D1, D2).
- Out of scope: as §1. A console or upload UI, audit history from a source, camps and health data, per-vendor adapters.

## What can start now

Checked against origin/main at `2cde4812`: Payments T0, T1, P2-T1 and P2-T2 have landed. **Everything down to QE1 starts without waiting for Payments, Credit or Passes.** Only the last group waits.

| Order | Task | Start | Design's task |
|---|---|---|---|
| 1 | **I0** `IMPORT_COVERAGE` and its spec | **Now**, first and alone | T1, part |
| 2 | **I1** schema, ERD, roles, config, rules | **Now**, after I0 | T1 |
| 2 | **I2** the format and the row validator | **Now**, after I0 | T3, part |
| 2 | **I3** streaming snapshot, snapshot core module | **Now**, needs nothing | T2 |
| 3 | **I4** imported line kinds | **Now**, needs nothing | T6, part |
| 3 | **I5** `adapt`, the fake-centre fixture | **Now**, after I2 | T3, part |
| 3 | **I6** `CentreStatus.prelive` in the api | **Now**, after I1 | T8, part |
| any | **D1** G-M1–G-M5 | **Now**, needs nothing | §18 |
| 4 | **I7** CLI skeleton, `ImportDb`, the grant | **Now**, after I1, I3 | T5, part |
| 5 | **I8** `stage`, staging, the file store | **Now**, after I2, I7 | T4, part |
| 6 | **I9** `check` and the report | **Now**, after I5, I8 | T4, part |
| 7 | **I10** commit engine, config and people | **Now**, after I3, I9 | T5 |
| 8 | **I11** bookings, visits, past payments, future-booking postings | **Now**, after I4, I10 | T6 |
| 8 | **I12** erasure, merge, purge, archive | **Now**, after I10 | T7 |
| 9 | **I13** `verify`, `revert`, `golive` | **Now**, after I6, I11, I12 | T8 |
| 10 | **W1** `prelive` and the small reads | **Now**, after D1, I6, I11 | T9 |
| 10 | **G1** performance gate | **Now**, after I13 | T11 |
| 11 | **QE1** real stack, regressions, everything but open money | **Now**, after W1 | T10 |
| 12 | **I14** credit and debts, refund to credit | **Waits** for Payments T2, T3 | §19 "Payments" |
| 12 | **D2** G-M6 | **Waits** for Payments D3 | §18 |
| 13 | **I15** billing documents, closing the series | **Waits** for Payments T7 | §19 "Payments" |
| 14 | **I16** passes, memberships, vouchers, products, discount codes | **Inside the passes card** (§7.7) | §19 "Passes" |
| 15 | **QE2**, then **R1** full rehearsal | **Waits** for all above | T10, T12 |

Credit adds no step of its own: `customer_credit` is the ledger's (§7.7). Until I14 and I15 land, `check` validates those files and reports their totals, and `commit` refuses with the §7.7 message, so a centre's data can be tried today and nothing is dropped silently.

## Global Constraints

- **Nothing external:**
  - No vendor is contacted and no real centre's data enters the repo. The fixture is invented. The first real mapping profile is written from the first real file.
  - No other product's code, wording, layout or column names, in the fixture either.
- **Personal data:**
  - The report, console output and logs hold no personal values (§6, NFR-11). A failing Postgres error passes through `scrubbedError`.
  - Plain source files never enter the repo, `Document` or logs. Never write a real export under `api/`.
- **Tenancy:**
  - A batch writes one centre, under forced RLS, as `bts_import`. It never sets `app.platform_restore`. Every staged reference resolves through staging or `ExternalRef` of this source, never as a raw uuid.
  - All SQL is parameterised, or built from catalog identifiers through `ident()`.
- **Data and audit:**
  - Never edit an applied migration. Migration timestamps are **hand-set after the latest on main at landing** (today `20261031160000_number_series_backfill`). Rerun the drift check after the last rebase.
  - `docs/erd.md` changes in the same commit as the schema, carried by I1 (and by I16 for the passes card's rows). **Line 3 is never touched** and nobody re-asks for approval.
  - Money is integer minor units, parsed without floats. Every opening posting goes through `LedgerService`, never bulk SQL (§7.1).
  - Raw SQL sets `updated_at` itself, because Prisma's `@updatedAt` doesn't apply there and the column has no default.
- **Contract:**
  - A task that changes a DTO re-dumps `api/openapi.json` in its commit, and updates the typed web fixtures if it adds a required field (table below).
  - No task adds a route. `AUDITED_WRITES` gets no line; the route inventory asserts none under `import` (I6).
- **Fidelity and copy (W1, D1, D2):** effective fidelity strict. Tokens only, copy through `t()` in cs and en, gender-neutral, promises only what the system does (no opening date). Touch targets at least 44 px. No explainer or KPI cards. Patch `docs/html/files/mockups.html` directly.
- **Gates (owner, restated):**
  - Risk level **high** for every api task here, because they touch migrations, tenancy or money; D1 and W1 are **medium**. An independent review runs before the card closes, and never blocks the next task.
  - Per task: `ts:check`, `lint:check`, `knip`, `depcruise` in the touched workspace, plus only the touched or added suites (`npm run test:e2e -- --testPathPatterns=<yours>`, `npm run test:e2e:pg -- --testPathPatterns=<yours>`, `npx vitest run <paths>`). Full `node scripts/verify.mjs` and full `test:e2e:pg` run once at QE1 and once at QE2.
  - Every task has its real-runtime evidence, below. Web evidence uses Playwright with Chrome on the agent's own `127.0.0.x:5173`. Read your own screenshots; don't send them to the owner.
- **Throwaway database, always:** every CLI, migration and seed step runs on a throwaway database created for the task and dropped afterwards, never on the shared dev database or the owner's live copy. Evidence centres are created with `POST /platform/centres` there. A `test-*` user becomes its centre admin by a `StaffMember` row in that throwaway database only; the Keycloak user is never touched.
- **Roles are cluster-wide:** `bts_import` must exist on the dev cluster before I1's migration can run anywhere (P3). I1 creates it there first and says so in its report.
- **New dependencies:** I5 adds `csv-parse`, `iconv-lite`, `exceljs`. A commit adding an api dependency breaks every worktree junctioning the main checkout's `node_modules`, so I5 runs `npm install --ignore-scripts` in the main checkout's `api/` and says so.
- **Parallel agents:**
  - **At most 3 of this plan's tasks at once.** Payments runs alongside, so rebase carefully on `schema.prisma`, `docs/erd.md`, `.dependency-cruiser.cjs` and `src/sales/ledger/`.
  - Own worktree of origin/main under the scratchpad, `node_modules` junctioned, junctions removed before `git worktree remove`. Land by rebasing on origin/main, `git update-ref refs/heads/main <NEW>`, `git push origin main`. Never `--no-verify`, never touch `git stash`. CI is disabled: don't trigger it.
  - Ports 4173 and 8113–8115 are the owner's live copy. Don't reset or delete any `test-*` Keycloak user.
- **Wiki:** agents never edit `.wiki/`. ADR drafts A–I (§21), the new open questions (§22), `.wiki/dev-environment.md` for the role and the two env vars (§15.4), and the card land through `/wiki-sync` from this plan's running notes.
- **Docs:** I13 writes `docs/import/runbook.md` (§8.7), W1 keeps `docs/testing-guide.md` current (§18).

## Owner questions

None block the build; all three of §16 are decided. See "Owner handoffs" at the end for what is still owed before the first live centre.

## Mismatches found on main, and how they are resolved

Checked against origin/main at `2cde4812`. Paths and symbols not listed here exist as the design names them, including `migration_equity`, `imported_settlement` in the enums and in `IS_SETTLEMENT` (`src/sales/ledger/balances.ts`), `SnapshotKind.pre_import`, `DocumentKind.import_report`, `ActorKind.import`, `ConsentSource.imported`, `BookingOrigin.imported_history` and its trigger, `OrderLineKind.imported`, `customer_number_seq`, `checkin_attendance_actor`, `AuditService.recordAs`.

| # | Design says | Main or the design itself says | Resolution |
|---|---|---|---|
| M1 | Top and §19: T1–T9 start now, the rest "waits for Payments" | T0, T1, P2-T1, P2-T2 have landed: every payments table, `LedgerService`, `postLedger`, company and series exist | P1: `company`, `number_series` and future-booking postings move forward. Only credit, debts, the refund rule and documents wait |
| M2 | §7.7: future-booking postings wait for Payments | Since T1 a status alone no longer means paid. A `confirmed_paid` imported booking with no entries reads unpaid, and its cancel and move post against nothing | I11 posts them with the booking |
| M3 | §7.2: future charge is "the native `bookingConfirmed`" | `LedgerSettlement.actor()` reads `ActorContextStore` and would write `system` from the CLI, and `posting.ts` is forbidden by `ledger-private` | P7: same entries through `chargeEntries`, actor `import`, built in a new `ledger/opening-postings.ts` |
| M4 | §4: `bts_import` as a member of `bts_app` "holds exactly the runtime's table rights, plus staging" | §15.1 denies `bts_app` writes on `import_external_ref`, `imported_payment`, `import_batch`. Inheritance alone can't write them | P4: the grant table below, explicit grants for `bts_import` |
| M5 | §4: `bts_platform` may `SET ROLE` to `bts_import` | A plain `GRANT bts_import TO bts_platform` makes `bts_platform` inherit `bts_app`'s rights, undoing `REVOKE UPDATE ON document` and possibly the `appendOnly` reading in `catalog.ts`. `SET ROLE` is also checked against the session user, which the PGlite superuser hides | P3: `WITH INHERIT FALSE, SET TRUE`, tested on real PostgreSQL |
| M6 | §15.1: new models via default grants | `ALTER DEFAULT PRIVILEGES` gives `bts_app` and `bts_platform` everything on a new table. If `bts_platform` lost DELETE, the catalog would read the table as append-only and a restore would keep its rows | P4: `REVOKE` first for `bts_app`; `bts_platform` keeps all, pinned by a test |
| M7 | §10.2: the closing stage moves `customer_number_seq` | A blank number takes `nextval` in stage B. A later chunk's imported `100005` can then collide with the walk-in number just given, and the unique index fails the commit | P8: advance **before** the customers step |
| M8 | §10.2: duplicate numbers in the file are a blocker | A file number can also equal a live profile's number, with a different person | I9 adds blocker `CUSTOMER_NUMBER_TAKEN` |
| M9 | §4, §8: commit "takes the `centre-data:<id>` advisory lock" | `lockCentreData` is `pg_advisory_xact_lock`, gone at the end of a chunk. `SessionLock` exists and uses the same `hashtextextended` key | P9 |
| M10 | §2.1 table | §10.3, §8.7 archive the source, §3.1 needs `templates`, §8.5 needs `--drop-pending`; none is listed, and a console-suspended `prelive` centre has no way back | P10: `templates`, `archive-source`, `prelive` added |
| M11 | §8.5: reactivate refuses "a suspended centre with an unverified batch" | A suspended centre with a *verified* batch, not yet live, would reach `active` past the gate | P11: `ImportBatch.wentLiveAt`; any written batch not through `golive` holds the centre |
| M12 | §8.6: `golive` invalidates the resolver | `CentreResolver` caches 60 s in the api's own process. A CLI can't reach it | P12 |
| M13 | §8.3: "NDJSON read line by line" | `openArchive` authenticates the whole file before parsing a line ("nothing unauthenticated is ever used"). A stream hands out plaintext before the GCM tag | P5: two passes |
| M14 | §8.3: streaming export | `readCentre` puts accounts right after the centre, but only knows them after reading every row | P5: accounts after the rows, reader order-tolerant, no format bump |
| M15 | §11 budgets restore at 30 min | `orderSelfReferenced` does a `rows.find` with `JSON.stringify` per row and per FK: quadratic. `customer_profile` at 20 000 rows has a self-reference | P5: a `Map`; only self-referencing tables are buffered |
| M16 | §8.3: "the CLI module omits the hook" | `DataJobRunner` carries the hook and `SnapshotService` injects the runner; `SnapshotsModule` also holds controllers. `create` and `RestoreService.create` read `PlatformActor`, which needs a request; both run in the background | P6: `SnapshotCoreModule`, `DataJobBootSweep`, `exportPreImport`, `restoreForImport` |
| M17 | §8.3: a snapshot marked `INTERRUPTED` makes the commit stop | `runExport`'s last update has no status condition, so it writes `ready` over the sweep's `failed` | P6: conditional update; the CLI reads the row after |
| M18 | §3.4: "the same pure validators as the DTOs" | The settings rules are class-validator decorators in `booking-rules.dto.ts` plus service code. No pure validator exists. `validatePriceListBody` does exist | I10 extracts `src/booking/rules/booking-rules.validate.ts`, called by DTO path and importer |
| M19 | §12: the report goes by "the existing sweep" | `sweepDocuments` takes only `personal` and `special_category` documents with an anonymised subject, in `active` centres. An `internal` report is never swept | The purge job deletes it, row and bytes (I12) |
| M20 | §10.3: erasure deletes staging rows by `target_id` | §15.1 gives `bts_app` nothing on staging, and erasure runs as `bts_app` | P4: column `SELECT` plus `DELETE` |
| M21 | §10.3: the erasure step uses `IMPORT_TOMBSTONE_KEY` | Steps inject nothing and are bound with `useValue` | P13: `useFactory`, key as a constructor argument |
| M22 | §10.3: hash includes `sourceId`; `check` looks up hashes | A re-import under a new `--source` label would miss the e-mail hash | P13: e-mail checked against every unarchived source |
| M23 | §15.4: `AuditedEntity` gains `ImportBatch` | `AuditActionEnum`, `AUDIT_CATEGORIES` and the web's `auditLog.action.*` are bound to it, and `AuditLogView.test.tsx` checks the bundle | I1 adds them all |
| M24 | §15.5 rules only | `platform-db-private`, `platform-module-leaf`, `ledger-private`, `sales-public-surface`, `pricing-public-surface`, `booking-public-surface`, `merge-steps-inject-nothing` all forbid what the design wires | P14: exact additions |
| M25 | §15.1 "Joi required" | A newly required env var breaks every worktree with a stale `.env`. P2-T2's pattern: required in stage and production, dev placeholder otherwise | Follow that pattern (I1) |
| M26 | §7.4 is "binding for payments" | Payments plan T2 doesn't carry it, and its walk goes per payment | I14 owns it, in the refund walk, after T2 lands. Noted to the orchestrator |
| M27 | §8.1: `qrToken` freshly random in set-based SQL | Tokens are `randomBytes(32).toString('base64url')`, and storing them in staging would keep a secret there | P15 |
| M28 | ERD `ImportBatchStatus.validated`, `dryRun` | §15.1 removes `dryRun`; nothing writes `validated` | I1's ERD delta drops `validated` too: `check` writes `dry_run_reported` |
| M29 | §15.4 names only `PRICE_LINE_KINDS` | §7.3 says both, and `TOTAL_LINE_KINDS` spreads `PRICE_LINE_KINDS`, so one edit serves both | No conflict; I4 tests both readers |
| M30 | §7.3 debt on a past booking | A second `imported` line on the booking's order, with `bookingId`, would double its total | I14: the booking's order gets a due part and a posting, no second line; a `fee` kind gets a `cancellation_fee` line |

## Plan decisions (beyond the design)

- **P1 — What waits, redrawn (M1, M2).** Loading waits for a card only when reading or using the money needs that card:
  - Now: `company`, `number_series` (I10); charge and settlement of future bookings (I11).
  - After Payments T2 and T3: `credit_balances`, `debts`, §7.4. A debt must be payable and writable off, and a merge of a profile with credit needs `ledger-profile-merge`.
  - After Payments T7: `billing_documents`, closing the series.
  - Until then: the file's `FormatFile.status` is `pending`.
- **P2 — The coverage spec comes first.** I0 lands before anything else, so every later task, in this card and any other, fails on an unclassified table. A table named by the design that doesn't exist yet carries `until`, and the row fails when the table appears, forcing its card to decide.
- **P3 — `bts_import` provisioning (M5).** In `docker/postgres/init/01-roles.sql`, in the same comment style as `bts_customer_erasure`:
  ```sql
  CREATE ROLE bts_import NOLOGIN NOBYPASSRLS;
  GRANT bts_app TO bts_import;
  GRANT bts_import TO bts_platform WITH INHERIT FALSE, SET TRUE;
  ```
  - The migration refuses to run without the role, as `20261031120000_customer_data` does.
  - `PROVISION_ROLES` in `test/pglite-db.ts` and `ROLES` in `test/config/pg-global-setup.ts` gain it.
  - An existing volume runs the three statements by hand, as the owner. I1 does this on the dev cluster before landing and gives the orchestrator the statements for the live copy's refresh.
- **P4 — Grants (M4, M6, M20).** The migration revokes from `bts_app` first, then:

  | Table | `bts_platform` | `bts_import` (own grants) | `bts_app` |
  |---|---|---|---|
  | `import_source` | all | `SELECT`, `UPDATE (archived_at, updated_at)` | `SELECT` |
  | `import_batch` | all | `SELECT`, `UPDATE` | none |
  | `import_external_ref` | all | `SELECT`, `INSERT`, `UPDATE` | `SELECT`, `DELETE`, `UPDATE (entity_id, updated_at)` |
  | `imported_payment` | all | `SELECT`, `INSERT` | `SELECT`, `UPDATE (customer_profile_id, method_label, reference, updated_at)` |
  | `import_tombstone` | all | `SELECT`, `DELETE` | `SELECT`, `INSERT` |
  | `import_staging.row` | all | `SELECT`, `UPDATE` | `SELECT (batch_id, centre_id, entity_type, seq, external_id, target_id)`, `DELETE` |

  `USAGE` on schema `import_staging` for all three. `app_enable_tenant_rls` applies to the staging table too; the catalog skips it because it reads only `public`. `app_import_advance_customer_number` is `EXECUTE` for `bts_import` only.
- **P5 — The streaming archive (M13, M14, M15).**
  - **Bytes unchanged:** `head | AES-256-GCM(gzip(NDJSON)) | tag`. `ARCHIVE_FORMAT_VERSION` stays 1, and an archive from before this task still restores (tested).
  - **Export:** one REPEATABLE READ READ ONLY step, as today. `DECLARE … CURSOR` per table, `FETCH 1000`, written with backpressure through gzip and cipher to a temp file, hashed as it goes. Order: `meta`, `centre`, rows in catalog order, `account` records (known by then). The step ends; then `document_bytes` one at a time, `end`, tag. `store` renames the temp file when the manifest is written.
  - **Restore, pass 1 (verify):** stream the whole file. Check size, sha256 and tag, count per table, check centre ids, collect the centre row, the accounts and the document keys. Nothing is used until the tag verified, which keeps the guarantee of `openArchive`.
  - **Restore, pass 1b:** a second read writes document bytes, with the `written` bookkeeping as today.
  - **Restore, pass 2:** the same one transaction, a third read. Rows come in catalog order and are inserted in the existing 1 000-row statements. A table with self-references is buffered for that table only, ordered through a `Map` keyed by the referenced columns. The tag is checked again at the end, inside the transaction, so a file that changed between passes rolls back.
  - **Limits:** `DATA_JOB_STEP.timeout` and `DATA_JOB_STATEMENT_TIMEOUT` come from `DATA_JOB_STEP_TIMEOUT_MS` and `DATA_JOB_STATEMENT_TIMEOUT` (Joi, today's values as defaults).
- **P6 — What the CLI may reuse (M16, M17).**
  - `SnapshotCoreModule` (`src/platform/snapshots/snapshot-core.module.ts`): `DataJobRunner`, `SnapshotService`, `RestoreService`, mapper, stores. `SnapshotsModule` imports it and adds the controllers and `DataJobBootSweep`, a provider holding only the `onApplicationBootstrap` of today.
  - `SnapshotService.exportPreImport(centreId, accountId): Promise<string>` claims, inserts `pre_import`, awaits `runExport`.
  - `RestoreService.restoreForImport(snapshotId, accountId): Promise<void>` is `create` without `PlatformActor` and `recordPlatform`, awaited instead of started. It audits through `recordAs(tx, centreId, change, ActorKind.import, accountId)`.
  - `runExport` and `runJob` finish with `updateMany where { id, status: running }`. Zero rows means the api's sweep marked it, so the CLI stops with `INTERRUPTED`.
  - `DataJobRunner.claim` and `assertNoRunningRestore` use `pg_try_advisory_xact_lock` and answer `DATA_JOB_RUNNING`. A blocking wait behind a commit's session lock would only time out as a 500. Pass 2 keeps the blocking `lockCentreData`.
- **P7 — Opening postings (M3).** `src/sales/ledger/opening-postings.ts`, pure, builds `LedgerPosting` values with `actor { kind: import, staffId: null }` and `occurredAt = cutoverAt`: `importedChargePosting`, `importedSettlementPosting`, `openingCreditPosting`, `openingDebtPosting`, `deltaPosting`. The step calls `LedgerService.post` with the step's transaction. An order mixing past and future bookings gets one charge part for the future lines only, and only they post.
- **P8 — The customer number sequence (M7).** The customers step begins by calling `app_import_advance_customer_number(p_max)` with the highest numeric number of up to 9 digits among this batch's staged rows, in one chunk's transaction. The function never moves the sequence back (`setval` under `GREATEST` of `last_value`, on the owner's rights). The closing step calls it again for re-runs. A restore doesn't lower it.
- **P9 — One job per centre (M9).** Order in `commit`: the snapshot through `exportPreImport`, which claims with the transaction lock; then `SessionLock.run('centre-data:<id>', chunks)`. So any `claim` in the api answers 409 for the whole commit. Inside, `commit` compares `progress.runId` with its own per chunk, and a restarted run takes the id over, so a stale second process stops at its next chunk.
- **P10 — Three more commands (M10).**
  - `templates`: writes `docs/import/`; no database, like `adapt`.
  - `archive-source --centre <slug> --source <label>`: sets `archivedAt`, deletes that source's tombstones, audit entry. No grant needed: it reads nothing about a person.
  - `prelive --centre <slug>`: suspended → `prelive`, allowed only while a batch holds the centre (P11).
  - `adapt` and `templates` dispatch before any Nest bootstrap, so they need no env and no database.
- **P11 — What holds a centre (M11).** New `ImportBatch.wentLiveAt`, set by `golive` on every written, unreverted batch. A batch *holds* the centre when its status is `committing`, `committed` or `failed`, and `wentLiveAt` is null. Console reactivate answers 409 `IMPORT_IN_PROGRESS` while one holds, whatever its verification. A batch never written holds nothing. A forward fix after opening therefore means suspend, `commit`, `verify`, `golive`, through the same gate.
- **P12 — Status changes from the CLI (M12).** The api's cache expires within 60 s.
  - `stage` and `golive` print that the change reaches the public site within a minute. The runbook opens at 07:00 with `golive` at 06:30, so this costs nothing.
  - `revert` suspends, then waits `IMPORT_STATUS_SETTLE_MS` (an injected constant, default 65 000, 0 in tests) before restoring, so no staff write from a cached `prelive` lands during the restore.
- **P13 — Tombstones (M21, M22).**
  - `tombstoneHash(key, centreId, sourceId, value)` is pure, in `src/import/tombstones/tombstone-hash.ts`, using `node:crypto` only.
  - `PERSONAL_DATA_STEPS` becomes `useFactory: (config) => [...]`, with `new ImportPersonalData(config.importTombstoneKey)`. The step still imports no Nest.
  - It runs **before** `CustomerPersonalData`, which clears the e-mail and the link.
  - It writes, per unarchived source, one hash per `ExternalRef` of that source and one of the e-mail. No `ImportSource` means none.
  - `check` tests ids against this source, and the e-mail against every unarchived source of the centre.
- **P14 — Dependency-cruiser, exact additions (M24), beyond §15.5.** Each lands in the task that first needs it.
  - `import-coverage-pure`: from `^src/import/coverage\.ts$` to `^(src/|generated|node_modules/)` (I0).
  - `platform-db-private`: from-exception `src/import/db/` (I7).
  - `platform-module-leaf`: from-exception `src/import/` (I7). New `import-platform-surface`: from `^src/import/` to `^src/platform/`, except `db/`, `snapshots/(snapshot-core\.module|snapshot\.service|restore\.service|archive|data-job\.runner)` (I7).
  - `ledger-private` and `sales-public-surface` admit `ledger/opening-postings`. New `opening-postings-from-import`: from `^src/(?!sales/|import/)` to that file (I11).
  - `pricing-public-surface` admits `price-lists/price-list.rules`; `booking-public-surface` admits `rules/booking-rules.validate` (I10).
  - `merge-steps-inject-nothing` extends its `from` to `^src/import/merge/import-profile-merge\.ts$`, allowed `customer-desk/merge/profile-merge.port`, `prisma/prisma.client` (I12). `personal-data-steps-inject-nothing` already covers `customer-data/steps`.
  - `no-orphans` and `knip.json`'s `entry` gain `src/import/cli/import.ts` (I2).
- **P15 — QR tokens (M27).** Each booking chunk generates tokens in Node and passes them as an array parameter joined by ordinality to the staged rows. Never in staging, never the source's.
- **P16 — Resume and the snapshot.** A re-run with `preImportSnapshotId` set and the batch `committing` or `failed` takes no new snapshot, or undo would restore a half-written state. A batch restored by `revert` returns to `dry_run_reported`, then `revert` sets `reverted`. `check` accepts `staged`, `dry_run_reported`, `failed` and `reverted`, so a corrected re-commit needs no new `stage` (§8.3) but always a new `check`.
- **P17 — The rest of `src/` never reaches the tool.** `src/import/` is reached only by `src/cron/import-purge.ts`, the merge binding and the erasure binding. Platform-centres reads `ImportBatch` by Prisma, and the card and panel read refs and `ImportedPayment` by Prisma, so `import-module-leaf` holds.
- **P18 — `prelive` guards.**
  - `@Public()` routes carry no token, so `CentreGuard` answers them: 503 `CENTRE_SUSPENDED` when `prelive` and the route isn't `@AvailableWhenSuspended()`.
  - `Access.kiosk()`: 503 in `prelive`. A kiosk is customers checking themselves in.
  - Every other route goes through `AccessGuard`, after authentication and after `staff` and `grant` are read: 503 unless `staff` is set, or the caller is a two-factor platform admin with a live grant. A grant holder still reaches only `support: true` routes, otherwise the existing 404.
  - A request with no token on a signed-in route stays 401.
- **P19 — Staff need a way in (G-M1).** The prelive page has one quiet "Přihlásit se" link to `START_ROUTE`. Without it a new centre admin can't reach the grant screen. It belongs in the D1 drawing. A customer who signs in gets 503 from `/me`, and `IndexRedirect` shows the same prelive page rather than a generic error.
- **P20 — Evidence before the fixture is complete.** Tasks before I9 use what they need from `canonical/`. `expected/` is finalised by I9 and extended by each commit task.

### Required DTO fields and the fixtures they break

| Field | Task | Fixtures to update |
|---|---|---|
| `CentreContextDto.prelive` | I6 | `web/src/test/mocks` centre context and the 2 files holding `suspended: false` |
| `CustomerCardDto.importedAt` | I10 | customer-card mocks |
| Panel DTO in `reception-booking.dto.ts`: `paidInSourceMinor` | I11 | reception-calendar fixtures, `BookingPanel.test.tsx` |

`CentreStatusEnum.PRELIVE` and `CheckInMethod` `imported` (I1) widen unions: run `npm run generate-api && npm run ts:check` in `web/` before committing.

## Phases

"[x]" = depends on. At most 3 run at once; a free slot takes the next ready task. D1 can take any free slot.

- **A:** I0.
- **B:** I1 [I0] ∥ I2 [I0] ∥ I3.
- **C:** I4 ∥ I5 [I2] ∥ I6 [I1].
- **D:** I7 [I1, I3] ∥ D1.
- **E:** I8 [I2, I7].
- **F:** I9 [I5, I8].
- **G:** I10 [I3, I9].
- **H:** I11 [I4, I10] ∥ I12 [I10].
- **I:** I13 [I6, I11, I12].
- **J:** W1 [D1, I6, I11] ∥ G1 [I13].
- **K:** QE1 [I13, W1], then `/wiki-sync` for what has landed and the orchestrator's live-copy refresh.
- **L (waits):** I14 [I13, Payments T2, T3] ∥ D2 [Payments D3].
- **M (waits):** I15 [I13, Payments T7].
- **N (inside the passes card):** I16.
- **O (waits):** QE2 [I14, I15, I16], G1 rerun, R1.

The card itself: the orchestrator runs `/change-request` with the design's "Card update" before I0. It doesn't block I0.

Tokens as calendar §12 (`tok`, `$ADMIN`, `$REC`), on the throwaway database. `$CLI` = `npm run import --`.

## Tasks

### I0 (api-dev): `IMPORT_COVERAGE`. Start: now, first

- **Files:** `api/src/import/coverage.ts`; `api/test/import/coverage.e2e-spec.ts`; `api/.dependency-cruiser.cjs` (`import-coverage-pure`).
- **Interface:** pure, no imports:
  ```ts
  type ImportTreatment = 'importable' | 'derived' | 'excluded'
  interface ImportCoverageRow {
    table: string                 // the @@map name
    treatment: ImportTreatment
    file: string | null           // canonical file; required when importable
    reason: string | null         // required when excluded or derived
    until: string | null          // the card whose migration creates this table
  }
  export const IMPORT_COVERAGE: readonly ImportCoverageRow[]
  ```
  Content: §14 row by row, in table names from `docs/erd.md`. `until: 'data-migration'` on the five import tables, `until: 'passes-memberships-vouchers'` on `Product`, `ProductPassItem`, `Pass`, `PassAllowance`, `PassUse`, `Membership`, `GiftVoucher`, `DiscountRule`, `DiscountCode`, `DiscountCodeRedemption`, `CodeAttempt`.
- **Tests:** `coverage.e2e-spec.ts`, reading the catalog (`pg_class`, schema `public`, relkind `r`, excluding `_prisma_migrations`), not a list:
  - `every table of the public schema has a row`, which also covers the non-RLS `centre` and `identity_user_account`;
  - `every forced-RLS table has a row` through `tenantTableNames`;
  - `a row with no until names an existing table`;
  - `a row with until names a table that does not exist yet`: so the card that creates it must remove `until`;
  - `importable has a file, excluded and derived have a reason`;
  - `no table appears twice`.
- **Evidence:** the suite run; then in the throwaway worktree add a dummy forced-RLS table migration, see the first test fail by name, and remove it.

### I1 (api-dev): schema, ERD, roles, config, rules. Start: now, after I0

- **Files:** `api/prisma/schema.prisma`; migrations, hand-timed in order: `*_import_enum_values` (`ALTER TYPE centre_status ADD VALUE 'prelive'`, `check_in_method ADD VALUE 'imported'`, alone, because a value can't be used in its own transaction), `*_import_tables` (generated plus hand SQL), `*_import_grants`; `docs/erd.md`; `docker/postgres/init/01-roles.sql`; `api/test/pglite-db.ts`; `api/test/config/pg-global-setup.ts`; `api/.dependency-cruiser.cjs` (the five rules of §15.5); `src/config/*` (Joi, `AppConfigService`), `api/.example.env`, `api/test/config/.env.test`; `src/audit/{audit.service.ts, log/audit-categories.ts, log/audit-log.enum.ts}` and the web's `auditLog.action.*` in cs and en; the exhaustive maps on `CentreStatus` and `CheckInMethod` (`platform-centre.mapper.ts`, `centre-context.mapper.ts`, `CentreStatusEnum`, the attendance mappers); `api/openapi.json`; `src/import/coverage.ts` (drop `until` on the five tables, add `ImportedPayment`, `ImportTombstone` treatment); `PERSONAL_DATA_MAP` rows (§10.3), with `test/customer-data/money-fixtures.ts` or `erasure-fixtures.ts` planting a row in each.
- **Content:**
  - §15.1 models plus `ImportSource`, `ExternalRef` from ERD diagram 6, and `ImportBatch.wentLiveAt` (P11). `ConsentRecord.importBatchId`. `ImportBatchStatus` without `validated` (M28). `ImportSystem` as approved. None in `SOFT_DELETE_MODELS`.
  - Hand SQL: forced RLS on all five through `app_enable_tenant_rls`; schema and `import_staging.row` with its PK, index and policy (§5.2); P4's grants; `app_import_advance_customer_number` (P8); the index on `import_external_ref (centre_id, entity_type, entity_id)`.
  - Config, per M25: `IMPORT_STORE_DIR`, `IMPORT_TOMBSTONE_KEY`.
  - Audit: `AuditedEntity` `ImportBatch`; actions `ImportBatch.created|changed`.
  - Nothing sets `prelive` yet, so a guard change can wait for I6.
- **ERD:** §15.2's diagram, `Entities`, `Enums`, Choices numbered at landing (today's last is 97), the implementation-note replacements, `wentLiveAt`, and `ImportBatchStatus` without `validated`. Line 3 untouched.
- **Tests:** `test/tenancy/tenancy-invariants.e2e-spec.ts`: RLS forced on all five, `import_staging.row` not in `tenantTableNames`. New `test/import/roles.e2e-spec.ts`: `bts_import lacks BYPASSRLS`; `bts_platform gains nothing from bts_app` (`has_table_privilege('bts_platform', 'document', 'UPDATE')` stays false, `audit_log_entry` DELETE stays false); `no import table reads as append-only` (`tenantTableNames`); `bts_app cannot insert import_external_ref or imported_payment, and cannot read staging's raw`; `bts_import inserts them`; the P4 table row by row. `test/pg/import-role.e2e-spec.ts` on the pg suite: a real `bts_platform` login runs `SET LOCAL ROLE bts_import`, which PGlite's superuser can't prove. `personal-data-map`, `coverage`, `AuditLogView.test.tsx`, `snapshots` green.
- **Evidence:** the three role statements on the dev cluster, quoted. Throwaway DB migrated from empty, `prisma migrate diff` no drift, `npm run seed`, api boots, `GET /health`. psql: `\d import_staging.row`; `SELECT rolbypassrls FROM pg_roles WHERE rolname='bts_import'` false; as `bts_import` with another centre's `app.centre_id`, an insert into `import_external_ref` refused with 42501. `npm run depcruise`.

### I2 (api-dev): the format and the row validator. Start: now, after I0

- **Files:** `api/src/import/format/{format.ts, format.types.ts, files/*.ts, parse-money.ts, validate-row.ts, manifest.ts, render-templates.ts}`; `api/src/import/cli/import.ts` (`templates` only, P10); `api/package.json` (`"import"`); `api/knip.json`, `.dependency-cruiser.cjs` (P14); `docs/import/` (generated templates, cs and en field guide); `src/import/coverage.ts` file names.
- **Interfaces:**
  ```ts
  interface FormatColumn { name: string; type: ColumnType; required: boolean | 'future' }
  interface FormatFile {
    file: string; entityType: string; stage: 'A'|'B'|'C'|'D'|'E'|'F'
    importClass: 'M'|'S'|'future-M-past-S'; naturalKey: string[] | null
    status: 'ready' | 'pending'; waitsFor: 'payments'|'passes'|'p4'|null
    columns: FormatColumn[]
  }
  export const FORMAT_FILES: readonly FormatFile[]           // §3.3 order, §13's reserved names pending
  validateRow(file, row, ctx: { currency }): { normalized, problems: RowProblem[] }
  validateManifest(json): { manifest, problems }
  parseMoney(text, decimals): number | RowProblem            // no floats
  renderTemplates(): Map<string, string>
  ```
  Pure per `import-format-pure`. Timezone reading sits in `src/import/check/` (I9), because `local-time-only-in-catalogue` keeps `@date-fns/tz` out; here an instant only has its shape checked. Status: `pending` for `credit_balances`, `debts`, `billing_documents`, `products`, `discount_codes`, `passes`, `memberships`, `gift_vouchers`, and §13's `persons`, `booking_participants`, `due_parts`.
- **Tests:** `test/import/format.e2e-spec.ts`: every type rule, by table; `unknown column refused`, including `password_hash` and `card_token`; `BOM tolerated`; `money: 1234.50, too many decimals, comma, negative, 0.1+0.2 stays exact`; `currency column that differs is a blocker`; `only customers is required`; `docs/import equals renderTemplates()`; `every importable coverage row names a FORMAT_FILES file, and every file has a row` (extends `coverage.e2e-spec.ts`).
- **Evidence:** `$CLI templates` with no env file and no database, then `git diff --exit-code docs/import`.

### I3 (api-dev): streaming snapshot and the core module. Start: now, needs nothing

- **Files:** `src/platform/snapshots/{archive.ts, snapshot.service.ts, restore.service.ts, data-job.runner.ts, data-job-boot-sweep.ts, snapshot-core.module.ts, snapshots.module.ts, store/snapshot-store.ts, store/filesystem.driver.ts}`; config for the two limits (P5); `test/platform/snapshots.e2e-spec.ts`, new `test/pg/snapshot-streaming.e2e-spec.ts`.
- **Interfaces:** P5, P6. `sealArchive` and `openArchive` give way to `ArchiveWriter` and `readArchive(stream, key): AsyncIterable<ArchiveRecord>` with a final tag check. `SnapshotStore` gains `openWrite`, `commitWrite(manifest)`, `openRead`, and drops what nothing uses (knip). `RestoreService.consentsAfter` excludes `source: imported` (§8.3).
- **Tests:**
  - Existing `snapshots` and `restore-erasure` suites green, unchanged in meaning.
  - `an archive sealed the old way still restores`, using a buffer-based seal kept in the test.
  - `a tampered byte fails before anything is written`; `a file changed between the passes rolls back` (driver wrapper).
  - `accounts after rows still remap`.
  - `self-referenced rows insert in order`, 20 000 `customer_profile` rows with merges, under a time budget.
  - `imported consents do not carry across a restore`; `a later desk consent still does`.
  - `claim answers DATA_JOB_RUNNING at once while the lock is held` (pg list).
  - `the boot sweep runs only with SnapshotsModule`; `a snapshot marked by the sweep does not become ready`.
  - `export and restore stay bounded in memory` on `test:e2e:pg` with generated rows: peak RSS sampled during the run stays under a stated limit at two sizes, not growing with row count.
- **Evidence:** on a throwaway DB, `npm run seed:volume`, then generated rows up to 3 M: export and restore through the platform routes, with timing and peak RSS reported, and counts equal. `GET` the snapshot row: `ready`. Name the exact numbers; G1 uses them.

### I4 (api-dev): imported line kinds. Start: now, needs nothing

- **Files:** `src/sales/orders/order-lines.ts` (`PRICE_LINE_KINDS` gains `imported`, so `TOTAL_LINE_KINDS` follows); new `test/sales/imported-lines.e2e-spec.ts`.
- **Tests:** rows planted directly, with `postFixtureLedger`, in `origin: imported`: `total reads the source amount` in `calendar.mapper`, `arrivals.mapper`, `reception-booking.mapper`, `my-bookings.mapper`, `customer-bookings.reader`, `booking-mail.source`, `coverage-courts`, `payment-reason.source`; `a move reverses the imported line` (`reversal` negative, total right, due part right); `a cancel writes the charge share down`; `currentPriceLines returns it, on its revision`; `history with imported lines and no account owes 0`; `fees stay out of the benefit report` still green; `an imported fee debt line reads with its own label through originOf`. §20's case 2.
- **Evidence:** throwaway DB, one imported future booking planted by SQL: `curl` its panel as `$REC` shows the source amount as total; `POST …/cancel`; psql: entries balance.

### I5 (api-dev): `adapt` and the fixture. Start: now, after I2

- **Files:** `src/import/adapt/{adapt.ts, profile.ts, read-source.ts}`; `src/import/cli/import.ts`; `api/package.json` (three dependencies); `api/test/fixtures/import/fake-centre/{source/, profile.json, canonical/, expected/, defects.md}`; `test/import/adapt.e2e-spec.ts`.
- **Content:**
  - §3.2: file and sheet, encoding, delimiter, decimal comma, date formats, column mapping or fixed value, value maps. Streaming. Refuses an unmapped value and an oversized file. No transform function until a real source needs one.
  - The fixture is exactly §17.1: invented centre "Sportovní areál Testov", XLSX plus Windows-1250 `;` CSV, about 300 customers and 3 000 bookings, one deliberate defect per §6 code named in `defects.md`, and all of §17.1's cases.
- **Tests:** `adapt.e2e-spec.ts`: `fixture source becomes canonical exactly`; `unmapped value refused, naming file, row and column, no value`; `a password column in the source never leaves adapt`; `corrupt XLSX fails cleanly`; `oversized file refused`; `path traversal in a named file refused`. `canonical` passes `validateRow` except the listed defects.
- **Evidence:** `$CLI adapt --profile test/fixtures/import/fake-centre/profile.json --in …/source --out <tmp>` with no database, then `diff -r <tmp> …/canonical`.

### I6 (api-dev): `CentreStatus.prelive` in the api. Start: now, after I1

- **Files:** `src/tenancy/centre.guard.ts`; `src/auth/authorization/access.guard.ts`; `src/centre/{centre-context.dto.ts, centre-context.mapper.ts}`; `src/platform/centres/platform-centres.service.ts`, `platform-centre.dto.ts`, mapper; `src/common/dto/error.dto.ts` (`IMPORT_IN_PROGRESS`); web copy for the code; `api/openapi.json`; web fixtures.
- **Interfaces:** P18. `CentreContextDto.prelive: boolean`. `summary()` gains `prelive`. The list filter accepts it. `setStatus(active)` calls `assertNoImportHolds(tx, centreId)` (P11), after the existing asserts; from `prelive`, reactivate is refused, and suspend works. No DTO or route can set `prelive`.
- **Tests:** `test/tenancy/prelive.e2e-spec.ts`, §17.3: `public route 503, allowlist passes` (`centre-context`, `files`, `health`); `customer token 503 on signed-in and optional routes`; `a guest on a signed-in route 401`; `this centre's staff pass`; `another centre's staff 503`; `platform admin with no grant 503`; `with a live grant, support routes pass and others 404`; `kiosk 503`. `test/platform/centres.e2e-spec.ts`: `reactivate refused while a batch holds, verified or not`; `a never-written batch holds nothing`; `a batch through golive holds nothing`; `reactivate of prelive refused`; `no route sets prelive`; support request allowed in `prelive`, still refused when suspended. Route inventory: `nothing under import`. **Jobs:** `test/import/prelive-jobs.e2e-spec.ts`: booking-complete, holds, reminders, student status, anonymise, notifications-send each skip a `prelive` centre, row counts unchanged.
- **Evidence:** throwaway DB, one centre set `prelive` by SQL. `curl` as `$ADMIN` of it: `GET /reception/...` 200; as `test-customer`: `GET /me` 503 `CENTRE_SUSPENDED`; anonymous `GET /centre-context` 200 with `prelive: true`; platform `POST …/reactivate` 409.

### D1 (orchestrator or web-dev): G-M1–G-M5. Start: now

- **Files:** `docs/html/files/mockups.html` only, with `data-gap` ids.
- **Content:** §18, with P19's sign-in link on G-M1: `screen-centre-prelive`; the staff banner; the "Před spuštěním" chip and row menu; the panel's "Zaplaceno ve starém systému" line; "Importovaný profil · od {date}" as one caption. Phone and desktop, light and dark.
- **Accept:** every state has a labelled frame. Screenshots read by the drawer.

### I7 (api-dev): CLI skeleton, `ImportDb`, the grant. Start: now, after I1, I3

- **Files:** `src/import/cli/{import.ts, import-cli.module.ts, import-cli.task.ts, args.ts, commands.ts}`; `src/import/db/{import-db.service.ts, import-db.module.ts}`; `src/import/grant/import-grant.service.ts`; `src/import/audit/import-audit.ts`; `.dependency-cruiser.cjs` (P14); `test/import/cli.e2e-spec.ts`, `test/import/grant.e2e-spec.ts`, `test/import/tenancy.e2e-spec.ts`, `test/pg/import-db.e2e-spec.ts`.
- **Interfaces:**
  ```ts
  ImportDb.step<T>(centreId, fn: (tx: TenantTx) => Promise<T>): Promise<T>
  // PlatformDb.run, then SET LOCAL ROLE bts_import, set_config('app.centre_id', …, true), statement timeout
  ImportGrantService.assertLive(tx, centreId, grantId): Promise<{ grantId, granteeAccountId }>
  // activeSupportGrantWhere, of this centre, grantee not null
  importAudit(tx, centreId, batchId, action, counts)  // AuditService.recordAs, ActorKind.import
  ```
  `src/import/cli/import.ts` uses `runTask(ImportCliModule, ImportCliTask)` for database commands. The module imports `SnapshotCoreModule`, never `AppModule` or `SnapshotsModule`. `args.ts` parses by a table, and an unknown command or flag exits non-zero, listing commands. Commands not yet built say so.
- **Tests:** `cli.e2e-spec.ts`: `booting ImportCliModule leaves a running snapshot row running` (§20 case 8); `unknown command exits non-zero`. `grant.e2e-spec.ts`, §17.3: no grant, expired, revoked, declined, another centre's, grantee erased; each refused. `tenancy.e2e-spec.ts`: `a row of another centre is refused by RLS` (§4's wrong row), for one table of each kind; `a step never leaves bts_import set after commit`. `import-db.e2e-spec.ts` (pg list): role switch on a real login; `current_user` is `bts_import`.
- **Evidence:** throwaway DB. Request a grant with `POST /platform/centres/:id/support-requests`, approve it as the centre admin. `$CLI` with a harmless command that calls `assertLive`, then with a revoked grant: refused. psql: the `AuditLogEntry` shows `actor_kind import`, counts only, and the centre admin's `GET /audit-log` lists it.

### I8 (api-dev): `stage`. Start: now, after I2, I7

- **Files:** `src/import/stage/{stage.service.ts, staging-writer.ts}`; `src/import/files/{import-file.store.ts, import-files.module.ts}`; `.dependency-cruiser.cjs` (`snapshot-store-private`, with its one-line reason); `test/import/stage.e2e-spec.ts`.
- **Interfaces:** `StageService.run({ centreSlug, sourceLabel, grantId, dir }): Promise<{ batchId, counts }>`. Creates or finds `ImportSource` by label; creates `ImportBatch` `staged` with `supportGrantId`, `startedByAccountId`, `cutoverAt`. Stores each file encrypted through P5's writer in `IMPORT_STORE_DIR`, with its sha256. Streams each CSV in chunks of 2 000 through `jsonb_populate_recordset` on the platform client; `target_id` uuid v7 in Node. Moves an `active` centre with no bookings to `prelive`, with an audit entry and P12's message. Refuses an unknown or unexpected file before writing.
- **Tests:** `stage.e2e-spec.ts`: `every row tagged with centre and batch`; `no row of a live table changes` (count of every forced-RLS table before and after); `a centre with bookings stays as it was`; `active with no bookings becomes prelive`; `refused without a grant`; `a CSV with an unknown column stores nothing`; `the stored file is encrypted and round-trips`; `no value in the log` (canary); `CSV injection-like and =1+1 ids stored as text`.
- **Evidence:** `$CLI stage --centre <slug> --source fake --grant <id> --dir …/canonical` on the throwaway DB. psql: staged counts per entity; the file under `IMPORT_STORE_DIR` holds no fixture name (`grep -c` on the raw bytes).

### I9 (api-dev): `check` and the report. Start: now, after I5, I8

- **Files:** `src/import/check/{check.service.ts, row-pass.ts, cross-row.sql.ts, plan-pass.ts, instants.ts, phones.ts, codes.ts}`; `src/import/report/{report.service.ts, messages.ts, sheets.ts}`; `src/import/tombstones/{tombstone-hash.ts}`; `src/customer/phone.ts` untouched, wrapped in `phones.ts` (§5.2); fixture `expected/`; `test/import/check.e2e-spec.ts`, `test/import/report.e2e-spec.ts`.
- **Interfaces:** `CheckService.run(batchId): Promise<{ reportSha8, skipCount, blockerCount }>`. Passes per §5.2. Writes `plan`, `problems`, `checksum`, `normalized`; voucher codes become hash and last four in the same pass (§3.3). Status `dry_run_reported`, `reportSha256`, `checkedAt`, `counts`, the schema fingerprint in `counts`. `check` accepts the statuses of P16.
- **Content:** every §6 code, plus `CUSTOMER_NUMBER_TAKEN` (M8), `ACTING_STAFF_UNKNOWN`, `FILE_NOT_LOADABLE_YET` (warning at check, refusal at commit, for a `pending` file with rows). §10.1's e-mail grouping happens here, not at commit (§20 case 4). Group membership overlaps per §7.6. §5.3's plan against refs, tombstones (P13) and live rows; tombstone counts carried with no detail. All six sheets, in cs and en by the centre's default language, string cells only, as a `Document` (`import_report`, `internal`, `retainUntil` 120 days) and in the working directory. `pending` files report their totals on the Money sheet.
- **Tests:** `check.e2e-spec.ts`: `every code: severity, row, copy`, driven by `defects.md`; `no live table changes`; `report sha stable`; `class M can never be a skip`; `open money is never a skip`; `DST: a missing local time blocks, an ambiguous one warns`; `a file naming another centre's uuid finds nothing`; `voucher codes absent from staging after check`; `a pending file with rows reports its totals`; `After go-live counts`. `report.e2e-spec.ts`: `sheets in cs and en`; `canary: no fixture name, e-mail or phone in the XLSX or the logs`; `no formula cell, =1+1 stays text`; `corrupt report dir fails cleanly`.
- **Evidence:** `$CLI check --batch <id>`. Open the XLSX with `exceljs` in a throwaway script and read each sheet critically; quote the Summary verdict. `grep` the file for three fixture names: none. Row counts of live tables unchanged, quoted.

### I10 (api-dev): commit engine, config and people. Start: now, after I3, I9

- **Files:** `src/import/commit/{commit.service.ts, chunks.ts, preconditions.ts}`; `src/import/steps/{import-steps.ts, step.types.ts}` and a file per step: `centre-settings`, `company`, `number-series`, `activities`, `resources`, `add-ons`, `opening-hours`, `customer-groups`, `price-lists`, `benefit-providers`, `customers`, `consents`, `customer-notes`, `group-memberships`; `src/booking/rules/booking-rules.validate.ts` (M18) with `booking-rules.dto.ts` or service calling it; `src/customer-desk/card/{customer-card.dto.ts, customer-card.mapper.ts, customer-card.service.ts}` (`importedAt`); `.dependency-cruiser.cjs`; `api/openapi.json`; web fixtures.
- **Interfaces:**
  ```ts
  interface ImportStep {
    entityType: ImportEntityType; file: string
    commit(tx: TenantTx, ctx: StepContext, fromSeq: number, toSeq: number): Promise<StepCounts>
    verify(tx: TenantTx, ctx: StepContext): Promise<ReconciliationLine[]>
  }
  export const IMPORT_STEPS: readonly ImportStep[]      // §3.3 order; check logic stays in I9's passes
  CommitService.run({ batchId, reportSha8, acceptSkips }): Promise<void>
  ```
  Preconditions §8.1, plus P16, P9 and `FILE_NOT_LOADABLE_YET` with the §7.7 sentence. Chunks of 10 000 with `synchronous_commit` off. One `INSERT … SELECT` per table, plus `ExternalRef`, plus `progress`, in one transaction. A spec pins that `IMPORT_STEPS` matches `FORMAT_FILES` where `status` is `ready`.
- **Content:** §3.4; adopt then create; created activities, resources and groups archived; price lists draft through `validatePriceListBody`; §10.1, §10.2, P8; one `self` person per profile; acting staff on notes and blocks; `anonymised_at` rows with the fixed label; §10.3's consent table; re-run rows of §5.3 for what's in this task.
- **Tests:** `commit-config.e2e-spec.ts`: `adopt by natural key`; `created items land archived, price lists draft`; `an invalid late-cancel rule blocks at check`; `company and number_series load`, `nextNumber never lowered`. `commit-people.e2e-spec.ts`: `a self person each`; §10.1 row by row (`family mailbox`, `same-person duplicate adds up`, `adopts a live profile with an account, nothing overwritten`, `a phone never matches`); `number kept and searchable`; **`a blank number never collides with a later imported 100005`** (M7); `a live number held by someone else blocks`. `claim.e2e-spec.ts`: §17.2. `consent.e2e-spec.ts`: §10.3 row by row, `a sign-up after import wins`. `rerun.e2e-spec.ts`: `an identical re-run writes nothing` (row counts and `updated_at`), `a claimed profile is untouched`, `an edited config stays ours`. `resume.e2e-spec.ts`: `a failure injected per step resumes to the same state as an uninterrupted run, row for row`; `a resume takes no second snapshot`; `a stale second process stops at its next chunk`. `no-side-effects.e2e-spec.ts`: `outbox empty`; `zero Keycloak calls through MSW`. `commit refuses`: `pending file with rows`, `stale report sha`, `wrong skip count`, `active centre`, `no grant`, `schema changed since check`. `test/customer-desk/customer-card`: `importedAt`, role and another-centre cases.
- **Evidence:** `$CLI commit --batch <id> --report <sha8> --accept-skips <n>` then run it again: second run's counts all zero, `updated_at` unchanged, quoted. `curl` as `$REC`: the card of an imported customer, by old number through `POST /customers/search`. Mailpit: no message.

### I11 (api-dev): bookings, visits, past payments, future postings. Start: now, after I4, I10

- **Files:** `src/import/steps/{bookings.ts, visits.ts, past-payments.ts, booking-mapping.ts}`; `src/sales/ledger/opening-postings.ts`; `.dependency-cruiser.cjs`; panel DTO, mapper and service in `src/booking/desk/`; `api/openapi.json`; web fixtures.
- **Content:**
  - §8.1 entire: the mapping table; `Order` when new, one `imported` line, a charge part only for a future booking, one participant, one event, tokens per P15, null trace and staff. The archived no-tier policy for history; the centre's current version for future.
  - **Future postings in the step's transaction (P1, P7):** charge T, then `imported_settlement` S per part and booking. No posting of any kind for history (§7.1).
  - §5.3's booking rows and `fullExport` deletion, with the difference posted through `deltaPosting`.
  - `paidInSourceMinor` from `ImportedPayment` by order.
  - `§7.4` isn't here: until I14 a refund above 0 stays `unsupported`, and a test pins that.
- **Tests:** `commit-bookings.e2e-spec.ts`, §17.2 and:
  - every row of §8.1's mapping; `a past upcoming and a future played block at check`;
  - **`a history row owes 0 and writes no due part`** (§20 case 1); `no booking without a participant`;
  - `a future imported booking checks in and writes attendance`; `blocks a native booking, 23P01 → 409`; `history does not block`;
  - `a paid future booking reads paid through settledByBooking`; `unpaid reads owed at ends_at`; `a mixed order posts only its future lines`;
  - `move and cancel post natively on imported lines`; `history update and delete refused for bts_import`; `no limitStrike`; `no qr token equals a source value, none in staging`.
  - `rerun.e2e-spec.ts` additions: `a changed future booking posts the difference, one status_changed event, no mail`; `played by the final load stays imported, completed`; `deletion inference only under fullExport`.
  - `ledger`: `every transaction sums to 0`; `the equity identity holds for future settled`.
  - `test/booking/...panel`: `paidInSourceMinor`, role, another centre's 404. `visits`: `Attendance method imported`.
- **Evidence:** `$CLI commit`, then `curl` as `$REC`: a future imported booking's panel (paid, total), `POST` check-in, attendance row quoted; a past booking's panel with "paid in source"; psql: `SELECT sum(amount_minor) FROM ledger_entry` = 0; `SELECT count(*) FROM notification_outbox` = 0.

### I12 (api-dev): erasure, merge, purge, archive. Start: now, after I10

- **Files:** `src/customer-data/steps/import-personal-data.ts`, `personal-data-steps.module.ts`, `personal-data-map.ts`; `src/import/merge/import-profile-merge.ts`, `src/customer-desk/merge/profile-merge.module.ts`; `src/import/cron/{import-purge.task.ts, import-cron.module.ts}`, `src/cron/import-purge.ts`; `src/import/source/archive-source.ts`; deployment config for the daily entry (§12) if the repo holds one, else a running note and open question; `.dependency-cruiser.cjs`.
- **Content:** P13; §10.3's table; §10.4; §12's retention, batched deletes. The purge clears `reportDocumentId`, then deletes the report's row and bytes (M19), and sets `purgedAt`. A failure on one batch continues and exits non-zero. Counts only in logs.
- **Tests:** `erasure.e2e-spec.ts`, §17.2: `not back by id`, `not back by e-mail with a new id`, `not back under a new source label` (M22), `refs gone, staging rows gone`, `tombstones hold no plain value` (GDPR canary extended), `merged duplicates`, `restore then re-import`, `archive removes tombstones`, `no ImportSource, no tombstone`. `test/customer-data/erasure-canary`, `export-canary`, `personal-data-map` green with the new rows; `imported_payment` in the customer's copy. `merge.e2e-spec.ts`: `refs and payments re-pointed`, `a re-run upserts into the survivor`, `preview equals merge counts`. `purge.e2e-spec.ts`: `staging, file, report by date`, `other batches untouched`, `reportDocumentId cleared first`, `one failure continues and exits non-zero`.
- **Evidence:** on the throwaway stack, erase an imported customer through `POST` as `$ADMIN`; `$CLI stage` plus `check` again: count line "{n} lidí…" in the XLSX, no row written. `node dist/cron/import-purge.js` with a date moved back on one batch.

### I13 (api-dev): `verify`, `revert`, `golive`. Start: now, after I6, I11, I12

- **Files:** `src/import/verify/{verify.service.ts, reconciliation.ts}`; `src/import/revert/revert.service.ts`; `src/import/golive/golive.service.ts`; `src/import/cli/commands.ts`; `docs/import/runbook.md`; `src/import/report/sheets.ts`.
- **Interfaces:**
  - `verify`: §8.4's table through each step's `verify`, a sheet appended to a new report version, `reconciliation`, `verifiedAt` only when every difference is 0. 20 random source ids, per §8.4, printed ids only. Money lines for `pending` files read "not loaded in this release".
  - `revert`: grant first, then the window check, then suspend if `prelive`, P12's wait, `restoreForImport`, `assertErasuresReapplied`, `reverted`, back to `prelive`, audit. Window: no `AuditLogEntry` with `entityType 'Centre'`, this `entityId`, `newValues.status = 'active'`, later than the snapshot's `createdAt`. That entry may have a null `centre_id`, so it is read on the platform client.
  - `golive`: §8.6's gate; `--drop-pending` (outcome `stale`); `--confirm`; status `active`; `wentLiveAt`; a `Centre` audit entry through `recordAs` with `ActorKind.import`.
  - `prelive`, per P10.
- **Tests:** `verify.e2e-spec.ts`: `a clean run is all zero`; `a row tampered after commit is caught`, per check. `revert.e2e-spec.ts`: `state equals the snapshot`; `refused after active`; `reverted recorded, staging kept, re-check then re-commit works`; `an adopted profile loses the import's consents`; `refused with no grant`; `an expired snapshot refuses`. `golive.e2e-spec.ts`: each gate item refuses alone (`no verifiedAt`, `a difference`, `future booking on an archived resource`, `activity with no published list`, `pending outbox`, `held booking`); `--confirm required`; `after golive reminders are the expected set` and `the report's after-go-live counts equal what then happens` (`no-side-effects`).
- **Evidence:** the full sequence on a throwaway centre with outputs quoted: `adapt`, `stage`, `check`, `commit`, `verify`, `golive --confirm`; then a second centre: `commit`, `revert`, psql counts equal the snapshot's manifest. Route answers per role before and after `golive`.

### W1 (web-dev): `prelive` and the small reads. Start: now, after D1, I6, I11

- **Files:** `web/src/centre/{boot.ts, BootFallbackView.tsx, CentrePreliveView.tsx}`; `web/src/app/{CustomerLayout.tsx, IndexRedirect.tsx, StaffLayout.tsx, PreliveBanner.tsx}`; `web/src/features/platform-centres/{CentresView.tsx, CentresTable.tsx, CentreRowMenu.tsx, CentreStatusAction.tsx, centre.format.ts}`; the panel and card components; `web/src/i18n` cs and en; `docs/testing-guide.md`.
- **Content:** G-M1–G-M5. `prelive` boots as `ok`, so staff routes render; `CustomerLayout` renders the prelive page in place of its outlet (P19). The console row shows the chip, menu Suspend only. Effective fidelity strict; the 8-item checklist per screen; assert `--mui-*` on the banner.
- **Tests:** vitest on `boot`, `CustomerLayout`, `IndexRedirect` with 503, `StaffLayout` banner, `CentresTable`, the panel line, the card caption, cs and en.
- **Evidence:** Playwright with Chrome, real login, centre set `prelive` on the throwaway DB. Anonymous: G-M1. `$ADMIN`: staff app with banner, **no 503 in the network log on any staff screen walked** (calendar, customers, settings), because a staff screen calling a `@Public()` route would fail here. Customer: prelive page. Console: chip. Then panel and card on imported data. 375 px and desktop, light and dark.

### G1 (api-dev): performance gate. Start: now, after I13

- **Files:** `api/scripts/generate-import-fixture.mjs` (seeded; only the script is committed). Results as a running note, then §11 and `docs/import/runbook.md`.
- **Content:** §11's table on dev compose PostgreSQL, a dedicated throwaway database, 20 000 / 500 000. Report measured numbers per step, RSS, NFR-1 and NFR-2 after `ANALYZE`, another centre's calendar during `commit`, and the audit log screen with 500 000 past `booking_event` rows. Rerun after I14 for the ledger share.
- **Accept:** a miss is investigated and written up before the first live centre; it blocks no other task.

### QE1 (quality-engineer): real stack, everything but open money. Start: now, after W1

- **Content:** full `node scripts/verify.mjs` and `test:e2e:pg` once. §17.4 on the real stack, a throwaway centre by PLT-1, grant approved in the browser. Reception finds an imported customer by old number and name, sees history read-only, checks in a future imported booking. A new Keycloak user with a fixture e-mail signs up through Mailpit verification, gets "we found your profile", sees bookings, **with no duplicate at the desk**. Mailpit shows only that verification. `$CLI revert` on a second run.
- **Regression:** `e2e/web/specs/data-migration.spec.ts`, authored by QE. It runs its CLI steps through a helper on the shard's own database.
- **Then:** `/wiki-sync` for what has landed; the orchestrator refreshes the live copy, adding the role first (P3).

### I14 (api-dev): credit and debts, refund to credit. Waits: Payments T2, T3

- **Files:** `src/import/steps/{credit-balances.ts, debts.ts}`; `src/sales/ledger/opening-postings.ts`; `src/sales/refunds/*` (§7.4; the walk gains a step for `imported_settlement` money with `paymentId` null, target forced to credit, `accepted` at once); `src/import/format/files/{credit_balances,debts}.ts` (`ready`); `src/import/verify/reconciliation.ts`; cancel preview DTO (one line reason, G-M6).
- **Content:** §7.2's two rows and the delta rule; M30. `verify` to the crown and per account. A tombstoned person's credit as one figure (§10.3).
- **Tests:** `money.e2e-spec.ts`, §17.2: `zero credit posts nothing`; `negative refused at check`; `each §7.2 row and the identity`; `a past order owes nothing`; `an imported debt counts in owedPastDue, blocks online booking, can be paid and written off`; `a delta while only opening entries`; `a delta refused once spent or paid`; `refund of an imported settlement goes to credit, Refund.paymentId null, accepted`; `a booking paid partly imported, partly native refunds each its own way`; `erased person's credit is one figure and reconciles`; `credit survives a merge onto the survivor`. `commit refuses` loses those two files.
- **Evidence:** `$CLI` sequence on fixture with credit and debts; `curl` as `$REC`: customer's credit and debt; cancel an imported paid booking: refund to credit; `$CLI verify` all zero. psql: `migration_equity` balance equals the identity.

### D2 (orchestrator or web-dev): G-M6. Waits: Payments D3

The cancel dialog's refund line for an imported prepaid booking, drawn with Payments' G-P3. W-side implementation goes in I14's follow-up or Payments W2, whichever lands later, as one line and one `t()` key.

### I15 (api-dev): billing documents, closing the series. Waits: Payments T7

- **Files:** `src/import/steps/{billing-documents.ts, closing.ts}`; format file `ready`; path-traversal guard on `billing_pdfs`.
- **Content:** §3.3 stage F: `BillingDocument` keeps its source number, no series, no order (ERD). `Document` `invoice_pdf` or `receipt_pdf` with bytes through `DocumentBytes`. Closing sets `nextNumber` above the highest imported of the same pattern (§7.6) and advances the customer sequence again (P8).
- **Tests:** `billing-documents.e2e-spec.ts`: `number kept`; `path traversal refused`; `oversized PDF refused`; `series next above the imported`; `re-run writes nothing`; `restore keeps the higher value`; `document in the customer's copy`, `erased per retention`.
- **Evidence:** `$CLI` on fixture; `curl` a document as `$ADMIN`.

### I16 (owner: the passes-memberships-vouchers card): its steps. Binding, §7.7

Not scheduled here. That card's plan cites §7.7 and carries `products`, `discount_codes`, `passes`, `memberships`, `gift_vouchers`, their merge, erasure and coverage rows, pass value postings, and removes `until` from its coverage rows, which its own migration forces (P2). The `credit` card carries spending, expiry from `as_of` and the erasure blocker for imported credit, nothing in the format.

### QE2 and R1: Waits: all above

- **QE2 (quality-engineer):** full gate; §17.4 with credit, debts, passes, vouchers; the regression spec extended.
- **R1 (operator):** §8.7's runbook, cutover style, on a test environment (XC-22) with the full-size set, including `revert`. **Tooling is "ready" only when this passes** (XC-27). Stays with the owner and hosting if no such environment exists yet.

## Owner handoffs (nothing here blocks the build)

- **Lawyer, before the first live migration:** tombstones and dated marketing consents (§16 item 2); the fallbacks are written.
- **Processing contract:** spec §11 item 10 now blocks the first migration too.
- **First real file:** spec §11 item 11; the first mapping profile is written from it. The agreed channel for receiving it (§22).
- **Hosting:** provisioning `bts_import` (P3's statements, including `WITH INHERIT FALSE, SET TRUE`), `IMPORT_TOMBSTONE_KEY`, `IMPORT_STORE_DIR`, the daily `import-purge`, a deploy freeze during a commit, `ImportFileStore` on object storage.

## Review Focus

§20 lists what reviewers check against the design. These are failure modes the code implies but the design's tests don't exercise; each test is in the owning task above.

1. **The membership grant (I1).** Without `INHERIT FALSE`, `bts_platform` silently regains rights on `document` through `bts_import` → `bts_app`. Nothing fails until a test reads `has_table_privilege`. And `SET ROLE` works on PGlite whatever the grants say, so only the pg suite proves it.
2. **A new import table reading as append-only (I1).** The restore would skip deleting it, and `revert` would then fail on an FK, only on a real revert.
3. **The blank customer number (I10).** The collision appears only when a blank row's chunk precedes a high imported number, and the fixture must hold exactly that order.
4. **A resume taking a new snapshot (I10).** Undo would then restore a half-written centre, and nothing looks wrong until someone needs it.
5. **Authenticated before used (I3).** Streaming tempts a reader into inserting rows before the tag. A tampered archive must fail with nothing written, and a file swapped between passes must roll back.
6. **The sweep's `failed` overwritten (I3).** An api restart during a CLI export, then `ready` on top. Conditional update, tested.
7. **Quadratic self-references (I3).** Passes on any small test; only 20 000 rows show it.
8. **`imported_settlement` without entries by booking (I11).** Posted only at order level, `settledByBooking` reads 0 and a paid booking shows unpaid. Each entry names part and booking.
9. **A mixed order (I11).** One past, one future booking: the due part and charge cover the future share only, or history becomes a debt (§20 case 1) by another route.
10. **`prelive` on `@Public()` (I6, W1).** No token reaches those routes, so `AccessGuard` can't tell staff from anyone. A staff screen calling one fails only in `prelive`, which is why W1's evidence reads the network log.
11. **The gate skipped through the console (I6).** A suspended centre with a verified batch must still refuse reactivate (P11).
12. **A stale cache around a restore (I13).** `revert` without the wait lets a staff write from a cached `prelive` land during the restore.
13. **The tombstone written too late (I12).** After `CustomerPersonalData` the e-mail is gone, so the step order is load-bearing, also in `ErasureReapplyService`.
14. **A report that isn't deleted (I12).** `internal` documents aren't in any existing sweep.
15. **The session lock on the wrong side of the snapshot (I10).** Taken before `exportPreImport`, its `claim` meets the CLI's own lock and refuses every commit on real PostgreSQL, while PGlite's single session passes.

## Implementation notes (running)

- **I0 (decision):** `ImportCoverageRow.file` holds one name, so a table several files feed (`sales_order`: `bookings`, `debts`; `ledger_*`: `credit_balances`, `debts`, `gift_vouchers`, `bookings`) names the first of §14. Names are §14's, without `.csv`. I2 reconciles them with `FormatFile.file` if it keeps the extension.
- **I0 (decision):** the spec's fifth test is slightly stricter than listed: an importable row also has no `reason`, and a derived or excluded row has no `file`.
- **I0 (downstream):** I1 removes `until` from `import_source`, `import_batch`, `import_external_ref`, `imported_payment`, `import_tombstone` in the commit that creates them, or `a row with until names a table that does not exist yet` fails. The last two names come from P4; I1's `@@map` must match them. `import_staging.row` has no row because the catalog reads only `public`.
- **I2 (decision):** `FormatFile.file` has no extension, matching `IMPORT_COVERAGE`; the file on disk is `csvFileName(file)`. `IMPORT_COVERAGE` rows gain `alsoFiles`, so "every file has a row" holds for files that only add to a table (`debts`, `persons`, `booking_participants`, `due_parts`). `document` now names `billing_documents`: §14's `billing_pdfs` is a folder, not a declared file, and a `pdf_file` column names a file in it.
- **I2 (deviation):** `bookings.status` gains `on_hold`, beyond §3.3's four values. §6's `HOLD_NOT_MOVED` and §8.1 need a value to act on; without it a hold could only read as `STATUS_UNKNOWN`. I9 emits `HOLD_NOT_MOVED` from it.
- **I2 (decision):** `required: 'future'` means `status = upcoming`, because the validator cannot compare a local time with the cutover without a timezone. A past `upcoming` is a blocker at `check` anyway (§8.1). The same rule picks the severity on `future-M-past-S`, and an unreadable status counts as future, so a paid future booking is never dropped.
- **I2 (decision):** `validateRow` answers a code, a column and a severity, never a value. Class M blocks and class S skips, except `COLUMN_UNKNOWN`, `MONEY_TOO_MANY_DECIMALS` and `CURRENCY_MISMATCH`, which always block (§3.1). Amounts are capped at the `Int` column's 2 147 483 647 minor units. Control characters are refused, because NUL would fail staging's jsonb.
- **I2 (decision):** beyond the listed interfaces, `validateHeader` and `validateFileSet` for I8's "refuse before writing", column types `ref` (target file, for I9's cross-row rules), `time`, `int_list`, `file_name` (no path, for `pdf_file`), `FormatFile.requiredFile`, `idRepeats` and per-column `guide` copy. Columns §3.3 leaves open are ours, from the schema; the passes files' and §13's reserved files' columns are provisional, and their owning cards may change them while `pending`.
- **I2 (deviation from P14):** `knip.json` is unchanged, because `npm run import` already makes the CLI an entry and knip's config hint rejects the redundant pattern. `no-orphans` gains it as planned.
- **I2 (downstream):** I1: `entity_type` on `import_staging.row` must accept every `FormatFile.entityType`, which includes values `ImportEntityType` lacks (`centre_settings`, `consent`, `customer_note`, `benefit_provider`, `booking_participant`, `due_part`). Text is the simple answer. `benefit_provider` needs a ref in any case, since `bookings.benefit_provider_id` points at it, so `ImportEntityType` should gain it. I8: raw cells go to jsonb before `validateRow` runs, so a NUL must be handled at `stage`. I9: `NAME_MISSING`, "order or booking" on `past_payments` and other cross-column rules are row-pass rules, not in `validateRow`. Consents have no `id`, so I10 dedupes them by customer, kind and `given_at`. `controlTotals` money stays text for I9 to run through `parseMoney` with the centre's currency.
- **I5 (decision):** `--in` holds a hand-written `manifest.json`, which `adapt` checks with `validateManifest` and copies to `--out`. Its figures are what the operator reads off the old screens that night, so no profile can derive them, and `stage` refuses a folder without one.
- **I5 (decision):** a mapped cell that fails no map but fits no date format or money shape stays as it is, so `validateRow` reports it at `check` with every other bad row. Only a value missing from a `map` stops `adapt`, as the design says. A map's target is not checked against the format's values, which is how `STATUS_UNKNOWN` and `VALUE_NOT_ALLOWED` can reach `check` at all.
- **I5 (decision):** beyond the listed tests, `adapt` refuses a non-empty `--out`, a symbolic link in `--in` and a repeated source header, and writes `*.part` files renamed only when all succeed, so a refusal leaves nothing `stage` would read. Without `--maxFileBytes` the limit is 2 GiB a file.
- **I5 (deviation):** a fourth source file, `src/import/adapt/verify-workbook.ts`, reads the whole zip (directory, inflate, CRC, 8× unpack budget) before `exceljs`. The stream reader never settles on a truncated or damaged zip: the promise stays pending and the night's run hangs with no error. Measured with a file cut in half and one with garbage in the middle. Cost: one extra inflate per workbook.
- **I5 (deviation):** the plan says `npm install --ignore-scripts` in the main checkout's `api/`. A dry run showed it would remove `pdfkit` and its tree, which another worktree is using, and bump 15 packages. Instead `csv-parse` went to the shared `node_modules` as is, and `exceljs` with its whole tree nested under `node_modules/exceljs/node_modules`, which changes no existing package. `iconv-lite` was already there at the same version. package.json and the lock on main are normal.
- **I5 (deviation):** the fixture has a generator, `api/scripts/generate-fake-centre.mjs`, not in the plan's file list. The canonical rows are its model and the source is derived from them, so "source becomes canonical" compares `adapt` with what was meant, not with its own output. Also the only sane way to edit an XLSX and `defects.md` together. Seeded: a re-run changes only the timestamps inside the XLSX.
- **I5 (tradeoff):** `exceljs` writes a sheet to the OS temp folder when the sheet precedes the shared strings in the zip, which is the normal order, so plaintext sits there until the sheet is read. It uses mode 0600 and removes it. The CLI runs where the raw export already is, so this adds no new reader; a killed process can leave one behind. Each target re-reads the workbook from the start, so a workbook with many sheets costs sheets × rows; T11's size is canonical CSV, so G1 does not measure it.
- **I5 (decision):** the cutover is 2030-03-23, so "future" stays future for years. A test that needs a booking today moves the clock.
- **I5 (downstream):** `defects.md` is machine-read: `check.e2e-spec` should use the table, as `adapt.e2e-spec` does. Layer `format` is held to exactly what `validateRow` answers. Codes starting `TBD_` are rules the design states without a name (invalid e-mail, repeated number, DST missing and ambiguous, status against cutover, payment with no target, membership overlap): I9 names them in the generator and regenerates. `manifest.actingStaffMemberId` is a placeholder (`ACTING_STAFF_UNKNOWN` until a test replaces it).
- **I5 (downstream):** I10, I11: a commit test can't use `canonical/` as it stands, because it has blockers and `pending` files with rows. Drop the rows `defects.md` lists as `blocker` or `skip` in layers `format` and `check`, and every `pending` file; nothing else names those rows (asserted). `K-VYSOKE-CISLO` (100345) is the last customer and `K00001` (blank number) the first, for review focus 3. `K-CISLO-OBSAZENO` needs a live profile holding 100002. I12: `K-SMAZANA` is the erased person, with a booking `R-SMAZANA`. I8: the fixture holds a control character (`K-ZNAK-VADNY`) but no NUL, so a NUL test builds its own file. Past payments' `paid_at` in summer carry `+01:00` on purpose as plain text; nothing reads them as the centre's local time. `expected/rows.json` holds row counts only; I9 adds the rest.
- **I5 (follow-up, for the orchestrator):** the next `npm ci` in the main checkout replaces the nested `exceljs` layout with the normal one, and removes `pdfkit` unless Payments has landed it by then.
- **I4 (deviation):** the plan names only `order-lines.ts`, but that edit alone breaks reads. `currentPriceLines` now returns `imported`, and `MyBookingsMapper.mapLines` threw on a kind with no customer view, so every panel and "my bookings" read of an imported booking answered 500. `BookingLineKindEnum` gains `imported`, which widens the OpenAPI union.
- **I4 (deviation, binding for I11):** with `imported` in the totals, a played `imported_history` row read `unpaid` with the source amount outstanding on the calendar, the panel, the hover card, the customer card and "my bookings", which is §20 case 1 by another route: `completed` isn't an ended status, so those readers took total − settled, not the ledger. New pure `payableMinorOf` in `booking-status.ts`: history pays against 0, so it reads `paid`, settled 0, outstanding 0, as a total of 0 did, and its `totalMinor` and lines still show the source amount. `reception-calendar.e2e-spec` pinned the old read on a history row with a `court_time` line, and now pins this one.
- **I4 (decision):** benefit cards keep their own line lists (`benefit-report.service`, `benefit-reason.source`, because depcruise keeps `sales/orders` out of reach), so they gain `imported` by hand. `PLAY_LINE_KINDS` and `PLAY_LINES` gain it too: the format's `bookings` has `benefit_cards`, an imported line is one sum with no split, and leaving it out would make cards cover 0 of it. After a move the new `court_time` lines apply as usual.
- **I4 (decision):** "an imported fee debt line reads with its own label" needs a field to read: `DebtItemDto.label` (required, nullable), filled by `originOf` from the fee line, null for our own fees and charges. Not in the plan's table of required DTO fields; `web/src/test/mocks/customerCard.mock.ts` gets `label: null`. Per M30 the line's kind is `cancellation_fee`, never `imported`, so it stays out of the total.
- **I4 (downstream):** W1 (api-only task, so not done here): `useCardCopy.debtTitle` should show `item.label` when set, and `PanelMoney.lineLabel` tests `origin === 'imported_history'` only, so a future `imported` line shows `line.label`, blank when the label is null; it needs `line.kind === 'imported'` to read `receptionBooking.panel.line.imported`. I11: `bookings.amount` is `MONEY`, never negative, and it must stay so on the line: the `reversal` CHECK allows only 0 or negative, so a move of a negative imported line would fail. I14: write the fee line as `cancellation_fee` with the source's label. I15, Payments T7: a billing document's source line now has kind `imported`, printed by its label; a null label prints blank.
- **I3 (evidence, for G1):** throwaway `bts_stack_74`, `seed:volume` plus generated rows, jih at 3 003 884 rows in the manifest (`customer_note` 1 300 004, `booking` 500 245, `sales_order` 300 289, `customer_profile`, `customer_person`, `customer_consent` about 300 000 each). Through the platform routes, one test-platform-admin, Windows dev machine, PostgreSQL in Docker. Export 61 s, archive 183 903 534 bytes, row `ready`. Restore 13 min 26 s, `completed`, including its pre-restore export of 51 s; counts equal the manifest. Peak working set of the api process over both: **704 MB**. The code before I3, at only 300 000 notes: 1 752 MB on export, 3 029 MB on restore.
- **I3 (decision, not in the plan):** migration `20261031220000_foreign_key_indexes` adds 28 indexes. The first 3 M restore failed at its 2 h limit, rolled back whole. Deleting a parent row looks it up in every referencing table, and `booking (centre_id, order_id)` had no index: 300 000 orders each scanned 500 000 dead bookings. M15 found the same class of problem in Node only. 26 of them are Prisma `@@index`es; the 2 on `payment` are hand-written and not in the schema, because Prisma reads a declared index as a rename of the partial one on the same columns (`migrate diff` is empty). An index does not change the schema fingerprint. Partial indexes don't count: a lookup by value carries no predicate implying theirs. New test `every foreign key from a parent that grows with the customers has an index on its columns` fails on any later table, unless its parent is added to the list of small configuration parents.
- **I3 (deviation):** `INSERT_CHUNK` went from 500 to 1 000. P5 and §8.3 say "the existing 1 000-row statements", the code had 500.
- **I3 (deviation):** `export and restore stay bounded in memory` asserts live memory right after a forced collection, not RSS. In a jest worker RSS moved by 600 MB between two runs of the same code, so a test on it would be flaky or say nothing. Last run, live MB above boot: 30 at 30 000 notes, 136 at 300 000, limits 200 and 150 between the two. The RSS numbers come from the real api, above.
- **I3 (decision):** pass 1 keeps a sha256 per document, and pass 1b writes bytes only if they match. Otherwise a file changed after pass 1 could overwrite a surviving document's file before any tag check, and no rollback covers files. Every read also rechecks size and sha256 against the manifest at its end.
- **I3 (decision):** pass 2 refuses tables arriving against this database's catalog order, with `SNAPSHOT_SCHEMA_MISMATCH`. The old code regrouped rows, so it survived a foreign key changed with no column changed (the fingerprint hashes columns only). Streaming can't regroup. It fails cleanly and rolls back.
- **I3 (tradeoff):** an export that dies with its process leaves `<id>.snapshot.tmp` in the store: encrypted, no manifest, and never swept. For 3 M rows that is 184 MB. Worth a line in the runbook (I13).
- **I3 (open question for G1 and the runbook):** pass 2 of 3 M rows took about 12 min against the default `DATA_JOB_STEP_TIMEOUT_MS` of 15 min, which is little margin on a slower disk. The evidence ran with 2 h and `DATA_JOB_STATEMENT_TIMEOUT=2h`. Defaults stayed as P5 says; the runbook should raise both for a final load. A pass-2 timeout rolls back whole, so the failure is safe.
- **I3 (downstream):** I7: `SnapshotCoreModule` exports `DataJobRunner`, `PlatformActor`, `RestoreService`, `SnapshotService`, and `exportPreImport` and `restoreForImport` open their own CLS context. `restoreForImport` throws `DataJobFailure` with the code, and `INTERRUPTED` when the sweep marked the row. `src/platform/snapshots/data-job.runner.ts` no longer has `DATA_JOB_STEP`; use `runner.step` and `runner.statementTimeout`. Wiki: `.wiki/dev-environment.md` gains the two env vars.
- **I1 (deviation):** `bts_import` was not created by the agent: the permission system refused the statements. The owner ran them on the shared dev cluster on 2026-11-01, and I1 landed after that. The first evidence ran on a throwaway `postgres:17-alpine` container; the landing's evidence ran on a stack on the shared cluster. Every other cluster, production included, needs the same three statements, as the owner, before this migration reaches it.
- **I1 (landing):** the migrations were hand-timed again at landing, to `20261101110000_import_enum_values`, `20261101110100_import_tables`, `20261101110200_import_grants`, because the branch waited for the role while Credit, Passes and Payments landed. Choices renumbered to 115–119.
- **I1 (deviation):** `ImportBatch.startedByAccountId` is nullable with `onDelete: SetNull`, as on `SupportGrant.granteeAccount`. A required, restricting key would make that person's own erasure fail at `app_account_erasure('remove')`. `stage` always sets it. ERD Choice 119.
- **I1 (deviation):** `AuditActionEnum` and the web keys also carry `ImportBatch.deleted`: `audit-log-read.e2e-spec.ts` requires all three verbs per audited entity. Nothing writes it.
- **I1 (deviation):** the index on `import_external_ref (centre_id, entity_type, entity_id)` is an `@@index`, not hand SQL, so `migrate diff` stays clean.
- **I1 (decision):** `ImportSource` has `@@unique([centreId, label])`, because I8 creates or finds by label and `archive-source` addresses it by label.
- **I1 (decision):** `finishedAt` of the ERD's old diagram is dropped with `dryRun`: §15.1's `checkedAt`, `committedAt`, `verifiedAt` and `purgedAt` replace it, and nothing would write it.
- **I1 (decision):** `import_staging.row`: `entity_type` is text, because files with no ref of their own (consents, notes) have no `ImportEntityType`. `plan` is text with a CHECK. No FK to `import_batch`, because a revert restores that table while staging stays.
- **I1 (decision):** the migration's guard also checks both memberships (`inherit_option`, `set_option`), so a hand-made `GRANT bts_import TO bts_platform` without `INHERIT FALSE` stops the migration instead of silently widening `bts_platform`.
- **I1 (decision):** `IMPORT_STORE_DIR` also goes into `scripts/test-stack.mjs`, per stack, like `SNAPSHOT_STORE_DIR`. `test/import/roles.e2e-spec.ts` also runs in the pg list.
- **I1 (downstream, I12):** `PERSONAL_DATA_MAP` holds `import_external_ref` (`deleted`), `imported_payment` (`anonymised`) and `import_batch` (`kept`), the last forced by its account FK. All three are `inCopy: false` for now, listed in `OUTSIDE_THE_COPY`. I12 writes the step and the copy's sections, and turns `inCopy` on (§10.3 also has the ref's source id and label in the copy). `richProfile` plants one row of each with no canary value; I12 puts canaries in `externalId`, `reference` and `methodLabel`.
- **I1 (downstream, I6):** `CentreStatusEnum.PRELIVE` is in the DTOs and in the list filter's validation message. On the web a `prelive` centre still renders as suspended in `CentresTable`; nothing sets it yet.
- **I1 (downstream, I7):** `bts_import` gets `SELECT` but not `INSERT` on `import_source` and `import_batch`, per P4: `stage` writes those on the platform client. `AppConfigService.importStoreDir` and `importTombstoneKey` (a `Buffer`) exist.
- **I1 (open question):** `app_import_advance_customer_number` reads then sets, per P8. A walk-in's `nextval` landing between the two can hand out a number once more; the unique index refuses it and the desk retries. Accepted as very unlikely in `prelive`.
- **I1 (from I2):** `ImportEntityType` gains `benefit_provider`. Staging's `entity_type` is text, so it takes every `FormatFile.entityType`, including those with no `ImportEntityType` (`centre_settings`, `consent`, `customer_note`, `booking_participant`, `due_part`). A file whose rows get an `ExternalRef` needs its value in the enum.
- **I1 (deviation, at landing):** `import_batch (centre_id, support_grant_id)` and `import_external_ref (centre_id, source_id)` gain indexes, in `*_import_tables`, because I3's `every foreign key from a parent that grows with the customers has an index on its columns` landed while the branch waited. Indexes rather than a longer list of small parents: a restore's delete of a source would scan every ref. The existing unique on `(source_id, entity_type, external_id)` does not serve the composite key.

- From the chosen start (passes plan's running notes): a pass can now have a `validFrom` in the future, and a membership a `startsOn` after a gap. An import keeps the source's dates as they are; a future one reads `upcoming` and can't be drawn until that day. A verifier must not treat a future `validFrom` as bad data.
- **I6 (deviation):** `PaymentsWorkTask` sent refunds unless the centre was `suspended`, so it would have moved money for a `prelive` one, against §8.5's "every job skips it". It now sends only for `active`; reconcile and render still run, as on a suspended centre. Not in the plan's file list. `gateway-refunds.e2e-spec` pins it.
- **I6 (decision):** P18 says a grant holder "reaches only `support: true` routes, otherwise the existing 404". That 404 exists on staff routes only, so that is where it applies. A grant holder's `signedIn` routes pass as they do on an active centre, because `DeskShell` boots the support layout from `GET /me`; a 404 there would leave the support reader with no screen. So a platform admin with a live grant could in principle call a customer route in `prelive`, under their own account. For the independent review.
- **I6 (decision):** `CentreGuard` answers `Access.kiosk()` routes too, not `AccessGuard`: it has the same reason as `@Public()`, no bearer token, so the two share one branch. `AccessGuard` has no allowlist branch because all four allowlisted handlers are `@Public()`; a future allowlisted signed-in route would fail closed there.
- **I6 (decision):** a guest on an `optionalSignIn` route answers 503. P18's "every other route" covers it, and the picker's reads are customer-facing. An invalid token there stays 401.
- **I6 (decision):** `assertNoImportHolds` and `importInProgress` sit in `data-job.runner.ts` beside `assertNoRunningRestore`, because P14's `import-platform-surface` admits that file, so I13's `prelive` command can share the definition of a hold.
- **I6 (decision):** a `prelive` centre suspended from the console with no batch holding can be reactivated to `active`. Nothing was written, so there is no gate to skip. With a batch holding, reactivate refuses and P10's `prelive` command is the way back.
- **I6 (decision):** the web's total in `centresSummary` adds `prelive`, or the subtitle would undercount. The rest of the web's `prelive` is W1's.
- **I6 (decision):** `prelive-jobs.e2e-spec` also runs each job after flipping the centre to `active` and asserts the work happens, so an empty fixture can't pass.
- **I6 (downstream, W1, runbook):** `CentreContextDto` reads the database and the guards read the resolver's cache (60 s). On the real stack, right after the SQL update, `GET /centre-context` said `prelive: true` while `GET /me` and `GET /site/public` still answered 200, until the cache expired. So the context can run a minute ahead of the guards, in both directions; `stage` and `golive` print that (P12).
- **I6 (downstream, W1, review focus 10):** the `@Public()` routes that answer 503 in `prelive` are `GET /site/public` and the public opening hours. A staff screen calling either fails only there.
- **I6 (follow-up, unrelated):** `gateway-refunds.e2e-spec` `GET /refunds › pages newest first` fails on main: the answer has `document: null` and the spec doesn't expect it. No file of this task touches it.
- **I7 (decision):** the harmless command is `grant-check --batch <id>`. It reads the batch's centre and grant, runs `assertLive` under `ImportDb.step`, writes the audit entry and changes no data. It stays as the operator's way to test a grant before a night's work. It takes a batch, not a grant, because an `ImportBatch` entry needs a batch id, and because it then passes the same gate `check`, `commit` and `verify` will. Until I8 the evidence writes the batch by SQL.
- **I7 (deviation):** `importAudit` is an injectable `ImportAudit.record(tx, { centreId, batchId, actorAccountId }, action, counts)`, not a function of `(tx, centreId, batchId, action, counts)`. It needs `AuditService`, and without the actor the entry couldn't say which grantee acted (§2.2). `counts` is typed `Record<string, number>`, so a value of a person can't fit. Empty old values make it read as `ImportBatch.changed`; `stage` must pass none to read as `created` (I8 adds that).
- **I7 (deviation):** `ImportDb.platform(fn)` beyond the plan's interface. Only `src/import/db/` may reach `PlatformDb` (P14), and the tool needs the login itself to find a batch or a centre before it knows which centre to set, and for I8's writes to `import_source`, `import_batch` and staging (P4).
- **I7 (deviation):** `src/import/refusal.ts` (`ImportRefusal`, code and message) is not in the file list. Every command needs it, and it is what separates an answer on stderr from a failure `runTask` logs to Sentry.
- **I7 (deviation):** `runTask` ends with `process.exit()` rather than `process.exit(0)`, so a task can set `process.exitCode` for a refusal without being logged as a crashed cron. No other task sets it, so they still exit 0.
- **I7 (decision):** `assertLive` refuses an id that is no uuid as not live, and `grant-check` an unknown or malformed batch id as `BATCH_NOT_FOUND`, instead of a Prisma error. One refusal for every grant problem, as the support reads give.
- **I7 (decision):** `args.ts` never echoes a value or an unknown token, because whatever the operator pasted can hold a person's data. `Object.hasOwn` keeps `constructor` from reading as a command. `commit` keeps `--report` and `--accept-skips` from §2.1; `golive` has the switches `--confirm` and `--drop-pending`. Their owners may adjust the table.
- **I7 (finding, production image):** `npm run import` needs `ts-node`, which `npm prune --omit=dev` removes, so in the image the command is `node dist/import/cli/import.js`, with the env from the platform. Ran here as `node -r dotenv/config dist/import/cli/import.js grant-check …` with the same answers. I13's runbook should give that form. `import.ts` loads the Nest modules with a dynamic `import()`, because `ConfigModule.forRoot` validates the env as the module file loads, and `adapt` and `templates` must need none.
- **I7 (finding):** `SnapshotCoreModule` brings `CustomerDataModule`, so the CLI's process also boots `KeycloakAdminModule`, `BillingModule`, `SettlementModule` and `CustomerModule`. `import-no-mail-no-keycloak` checks `src/import/`'s direct imports only, so it stays green. No notifications module loads and nothing here calls them, but "the tool never reaches Keycloak" holds at the import edge, not in the process. For the independent review; I3's restore needs that module for its erasure re-apply.
- **I7 (open question, I9, I10):** §2.1's `check`, `commit`, `verify` and `revert` take only `--batch`, so they read `ImportBatch.supportGrantId`, which is fixed by `stage`. §2.2 says a migration uses one grant per working session, and a grant lasts at most 72 h. So after 72 h, or a revoke, a batch can't go on without a new `stage`, and a `commit` resume can't take a new grant. The likely answer is an optional `--grant <id>` that replaces the batch's grant when it is live, audited; I9 or I10 decides, and adds it to `commands.ts`.
- **I7 (downstream, W1):** in `GET /audit-log` the row reads `actor: { kind: 'import', name: null }`, so the centre's log says "Import" and not which person; `actor_account_id` holds the grantee. And its one change is `action`, from null to the raw `grant_check`, which the screen prints as text.
- **I7 (downstream, I8):** add `stage`'s handler in `ImportCliTask.execute`, set its `runs` to `database` in `commands.ts`, and extend `ImportAuditAction`. `cli.e2e-spec` uses `stage` as its "not built yet" example, so point it at a command still unbuilt. Find the centre by slug through `ImportDb.platform`. `ImportDb.step` uses `runner.step` and `statementTimeout`; `platform` keeps Prisma's 5 s default, so a chunked load through it passes its own limits or gets a new option.
- **I8 (owner's decision, closes I7's open question):** `check`, `commit`, `verify` and `revert` take an optional `--grant <id>`, so a batch can continue on a new grant in a later working session, since a grant lasts at most 72 h. The new grant must be live and of the same centre; the change is audited and replaces `ImportBatch.supportGrantId`, so later commands read it. Without `--grant` a command reads the grant the batch holds. The flag is in `commands.ts` from I8; I9 implements it in `ImportGrantService`, and I10 and I13 call the same method.
- **I8 (decision):** the whole folder is read before anything is written, not only the file set and the headers: every CSV is parsed through once, with strict UTF-8 and csv-parse's width check. A broken quote or a Windows-1250 file found half way would otherwise leave half a batch, and a wrong encoding would store garbled names silently (`FILE_UNREADABLE`). It costs one extra read of each file. A symbolic link or a nested folder is refused (`FILE_NOT_PLAIN`).
- **I8 (decision):** a NUL becomes U+0001 on its way into staging. jsonb refuses NUL with an error that stops the folder and can quote the row; every column type refuses any other control character at `check`, so the row gets its own problem there.
- **I8 (decision):** a `stage` that fails after creating its batch removes the batch, its rows and its files. `ImportBatch.counts.stage` is written last, in the transaction that re-reads the grant, writes the audit entry and moves the centre, so a batch with no `counts.stage` never finished (a killed process): `check` refuses it.
- **I8 (decision):** `ImportBatch.counts` is grouped by command, `{ stage: { manifest, files, rows } }` (`src/import/stage/batch-counts.ts`). The manifest stays there because `check` and `commit` need `fullExport`, `defaultVatBp`, `actingStaffMemberId` and `controlTotals`, and it holds no person's value. A stored file's `sha256` is of the plain file, so the export handed over can be recognised; the driver's manifest holds the encrypted file's own.
- **I8 (decision):** a refusal never echoes an unknown column's name, only its position, because a file with no header has someone's data in its first row. A file name in the folder is named.
- **I8 (decision):** `external_id` is the row's `id`, else its natural key joined by `|` (`credit_balances`, `group_memberships`), else null (`consents`). So a re-run can find a ref for a file with no id of its own. I10 uses this column for the ref.
- **I8 (decision):** a source that was archived takes no new batch (`SOURCE_ARCHIVED`): archiving deleted its tombstones (§10.3), so a new load under it could bring back someone erased here. Not in the plan.
- **I8 (decision):** the PDFs of `billing_pdfs/` are stored too, as `billing_pdfs/<name>` in `counts.stage.files`, so I15 reads them from the store. Only the plain-file check applies here; I15 owns the size limit.
- **I8 (decision):** `ImportDb.platform(fn, 'long')` takes `runner.step`'s limits for a chunk, for the audit-and-status transaction and for removing a failed batch's rows. A chunk is its own transaction either way. Without it Prisma's 5 s stand, as for finding a centre.
- **I8 (deviation):** the evidence uses the seeded `skript` centre (active, no bookings), not a centre from `POST /platform/centres`. That route registers web hosts on the shared Keycloak client and sends an invitation, and the throwaway-database rule can't undo either. `test-centre-admin` became its admin by a staff row on the stack's own database.
- **I8 (downstream, I10):** `stage` can leave several batches of one source side by side, for example after a corrected file. Nothing here stops a second `stage` while another batch is `committing`; `commit`'s preconditions must decide what happens when two batches of one centre are both `staged` or further.
- **I8 (downstream, I12):** the purge calls `ImportFileStore.deleteBatch(batchId)` and deletes the batch's staging rows. Files are under `IMPORT_STORE_DIR/<batchId>/`.
- **I8 (downstream, runbook):** `IMPORT_STORE_DIR` and `SNAPSHOT_ENCRYPTION_KEY` must both exist where the CLI runs; the store uses the snapshot key, as §12 says.
- **I9 (deviation):** two files beyond the plan's list: `src/import/check/check-summary.sql.ts` (everything the sheets say, read once the passes are done) and `test/pg/import-stage-check.e2e-spec.ts`, because PGlite's superuser can't prove what `bts_import` may do. `import-platform-surface` admits `snapshots/catalog`, for the schema fingerprint; `hasPlainLocalPart` leaves the `IsPlainEmail` decorator as a pure function. `check` gains `--out <dir>`, default the working directory.
- **I9 (decision):** the codes the fixture left as `TBD_` are named in the generator: `EMAIL_INVALID`, `CUSTOMER_NUMBER_REPEATED`, `MEMBERSHIP_OVERLAP`, `LOCAL_TIME_MISSING`, `LOCAL_TIME_AMBIGUOUS`, `STATUS_CONTRADICTS_CUTOVER`, `PAYMENT_WITHOUT_TARGET`. New beyond §6, because the design states the rule or a commit would fail: `ID_REPEATED`, `TIME_RANGE_INVALID` (a booking ending before it starts), `REFERENCE_UNKNOWN`, `CUSTOMER_DUPLICATE_MERGED`, `BOOKING_OVERLAP_LIVE`, and the re-run codes of §5.3 and §5.4: `HISTORY_CHANGED_KEPT`, `BOOKING_CHANGED_KEPT`, `PROFILE_OURS_WINS`, `CONFIG_OURS_WINS`, `MONEY_CHANGED_AFTER_LOAD`, `DELETED_BOOKING_CANCELLED`, `DELETED_CUSTOMER_KEPT`, `DELETED_MONEY_ROW`.
- **I9 (decision):** `reportSha256` hashes the sheets' cells as JSON, not the XLSX file, whose own timestamps differ on every write. So a second `check` of unchanged data answers the same sha, which is what `--report` compares. The `Document` keeps the file's own `sha256`.
- **I9 (decision):** one report per batch. A second `check` deletes the earlier report's row and bytes, on the platform client, after the new one is recorded. An `internal` document is in no sweep (M19) and the purge knows only the latest, so an earlier one would stay for ever.
- **I9 (decision):** the row-specific part of a message sits on the row's line (`Překrývá se s řádkem 3015.`), and the heading carries the template without `{a}`, `{b}`, `{id}`, because §6 groups many rows under one heading. So §6's texts for `BOOKING_OVERLAP`, `RESOURCE_UNKNOWN` and `EMAIL_SHARED_DIFFERENT_NAMES` move their placeholder to that line; the others are verbatim.
- **I9 (decision):** a dependent of someone erased here gets plan `tombstoned` and no problem, not a skip, by the rows' `customer_id`. §10.3 says "follow to skips" and also "counted without detail"; a skip would print their booking's id in the report and enter `--accept-skips`. The Summary's "not moved" column counts both plans. Their raw rows stay in staging until the purge, like any other row of the batch, because `check` must read them again on a re-check.
- **I9 (decision):** same e-mail, same folded name and two different phones is two people: §10.1 lists only "phones equal or one absent" as one person, and pouring one's credit into another's account is the failure it wants to avoid. The second person loses the e-mail like any shared mailbox.
- **I9 (decision):** one person twice: the first row by latest visit keeps a plan of its own and the merged values; the others get plan `adopt`, its `target_id`, no e-mail and `normalized._duplicate_of` (its external id). **I10** creates one profile from the first and a ref per row. A key starting `_` is ours and stays out of the checksum; `_future` on a booking is the other one.
- **I9 (decision):** a row whose target won't load counts as a reference to nothing (`REFERENCE_UNKNOWN`, by the referring file's class), in `FORMAT_FILES` order, so a visit of a skipped booking follows it. A row with a blocker keeps no plan. A dropped row (a consent with no date, the shorter of two memberships) has plan `skip` and only a warning: it isn't in `skipCount`, since nothing about it needs accepting by §6's severity, but the Summary shows it as not moved.
- **I9 (decision):** a future `on_hold` with money paid is a blocker, not `HOLD_NOT_MOVED`'s skip: §6 says a paid future booking is never dropped.
- **I9 (decision):** `skipCount` counts rows, not problems, so one row with two bad cells needs accepting once; the Fix sheet's verdict counts problems. `counts.check.skipCount` is what `commit --accept-skips` compares; the schema fingerprint is `counts.check.schemaFingerprint`.
- **I9 (decision):** `ACTING_STAFF_UNKNOWN` is a blocker whatever the file holds, not only when a note or a block needs the person: a manifest naming someone who isn't there is wrong either way, and the row in the report has no row number (`celý import`). `FILE_NOT_LOADABLE_YET` is a warning per `pending` file with rows.
- **I9 (decision):** Adoption is by exact name. Files with a key over a date (`opening_hours`, `opening_exceptions`, `closures`) and the `pending` ones plan as `create` for now: their live match has a schedule's or a resource's scope to resolve. **I10** owns `adopt by natural key` and adds them to `ADOPTIONS` in `plan-pass.ts`, and decides what adopting `centre_settings` writes, because that row always exists. The report's After go-live reads the file's reminder and anonymisation settings first, then the live ones.
- **I9 (tradeoff):** `MONEY_CHANGED_AFTER_LOAD` blocks every changed money row and pass that has a ref. §5.3 allows a delta while the account holds only opening entries; no such ref can exist until I14 and I16, which replace this rule for their files.
- **I9 (tradeoff):** a config row with a ref that changed always reads as "ours wins", with no check of whether the admin touched it. §5.3 says "after adoption or admin edit". Config has no `updatedBy` to tell by, and a created row lands archived for the admin to review anyway.
- **I9 (decision):** the Money sheet compares a control total with what would open, or with the source total for a `pending` file. On the fixture `customers` reads 319 against 319, and a defect-free export agrees on both.
- **I9 (deviation):** `generate-fake-centre.mjs` no longer wipes `expected/`: `expected/check-summary.json` is a golden file of `check.e2e-spec`, reviewed by hand against `defects.md` (25 blocker problems, 13 skip rows, 17 warnings, 1 erased, with its live defects planted).
- **I9 (downstream, I10):** preconditions read `status = dry_run_reported`, `counts.check.blockerCount = 0`, `reportSha256` by its first 8 characters and `counts.check.schemaFingerprint`. Take the gate from `ImportGrantService.assertForBatch(tx, audit, batch, grantId ?? null)`. Rows to write: plan `create` or `adopt` or `update`; `normalized` holds instants as UTC ISO, money as minor units, `phone` as E.164 with `phone_raw`; `anonymised_at` rows have no personal column left. Notes over 500 characters still need splitting. A voucher's `normalized` holds `code_hash` and `code_last4`, never the code.
- **I9 (downstream, I12):** tombstones are read with `tombstoneHash(key, centreId, sourceId, value)` from `src/import/tombstones/tombstone-hash.ts`: the row's `external_id` with this source, the e-mail after `normalizeEmail` with every unarchived source. The step must write exactly those. Erasure deletes staging by `target_id` and external id; a duplicate's rows share a `target_id`.
- **I9 (downstream, I13):** `assertForBatch` is the gate of `verify` and `revert` too; `--grant` is in their flags already. The report's sheets are built by `buildSheets(model, language)`; a reconciliation sheet adds to `ReportModel`. `src/import/check/check-summary.sql.ts` `afterGoLive` is what `the report's after-go-live counts equal what then happens` must hold against: it counts as of the cutover, and a student's window is 14 days from it, without the task's 3-day catch-up.
- **I9 (downstream, runbook):** `check` writes `import-report-<batch>.xlsx` to the working directory or `--out`, ignored by git. The report goes to the centre by ordinary mail (§6). Only `check` prints a sha; the operator gives its 8 characters to `commit`.
- **I9 (open question):** the Fix sheet can name a source's own id, and §6 accepts that because an id means nothing without the old system. A source that uses an e-mail or a birth number as its id would put a personal value in the report. Nothing here can tell; the first real mapping profile should check it.
- **I10 (deviation):** `IMPORT_STEPS` covers every `ready` file except `bookings`, `visits` and `past_payments`, which are I11's. `commit` refuses any file with rows and no step (`FILE_NOT_LOADABLE_YET`, §7.7's sentence), `ready` or not, so until I11 an export holding bookings is refused rather than dropped. The spec pins the three names; I11 empties the list.
- **I10 (decision):** the design's two readings of a second run both exist. The same batch committed again answers all zero and writes nothing, no snapshot. A fresh `stage`, `check`, `commit` of the same export takes a new `pre_import` snapshot (it is a new undo point) and its steps write nothing: every count comes from the statements' own row counts, not from the plan.
- **I10 (decision, closes I8's note):** `commit` refuses while another batch of the centre is `committing` or `failed` (`OTHER_BATCH_UNFINISHED`), and when another batch was committed after this one's check (`REPORT_STALE`), since its plans are then stale. Batches merely `staged` or `dry_run_reported` side by side are fine.
- **I10 (decision, P16):** a snapshot is taken only when `preImportSnapshotId` is null, whatever the status: a failed batch that was re-checked is `dry_run_reported` with a half-written centre behind it. `check` clears `progress` and `failureCode`, so that next commit restarts from the top, where refs make it harmless. **I13:** a restore puts the batch back with the id null, which is what makes the corrected re-commit take a new one; pin that.
- **I10 (decision):** `centre_settings` and `number_series`: every centre has these rows from birth, so adopting them must still be able to write, or the file would never apply and a centre's first document would restart the old numbering. Written while no staff member of the centre has saved them (`notSavedByStaff`), and only a real difference writes. `updatedBy` alone can't tell: `PlatformCentresService.create` stamps the defaults with the platform admin who made the centre. Found by reading that code; the seed's null would have hidden it. A series also needs no issued document, and `nextNumber` only rises. After a staff save the settings row reads `CONFIG_OURS_WINS`. `company` is plain adopt-then-ours. Neither `company` nor `centre_settings` has an id, so they plan `adopt` on every run and write nothing.
- **I10 (decision, M18):** beyond `booking-rules.validate.ts` and `validatePriceListBody`, `src/import/check/config-rules.ts` holds what the catalogue, group, opening-hours, exception, closure, benefit and number-pattern CHECKs or their services would refuse, as `CONFIG_INVALID` by row and column, because a row that only fails at commit fails a chunk at midnight (§20 case 4's reasoning). New codes `CONFIG_INVALID`, `PRICE_LIST_INVALID`, with copy. Missing activity lengths get a sane default in the row pass: slot 60, horizon 30; it lands archived for review anyway.
- **I10 (decision):** a class S file whose id spans rows moves whole (`spreadSkips`): half a schedule or half a price list would read as the centre's real one. Each such row is a skip, so the count to accept rises by the sibling rows.
- **I10 (decision):** closures and exceptions overlapping a live row or an earlier row of the file, and two schedule ids with one scope and date, are `CONFIG_INVALID` skips at check (`findTakenPlaces`), not a failed chunk. A membership overlapping a live one is `MEMBERSHIP_OVERLAP`, the live one wins; the same start is adopted.
- **I10 (deviation from I9, per §3.3):** a court adopts by name **and** activity, as §3.3's natural key says; I9 had name only. A golden count moves: `resources` adopted 5, created 6. An id that spans rows adopts as one, and an adopted court keeps its own links. With two live rows of one name, the unarchived wins.
- **I10 (decision):** one id, one checksum: `unifyRepeatedIds` hashes the rows' checksums in file order, since one ref holds one. Otherwise every multi-row id would read `CONFIG_OURS_WINS` on every re-run.
- **I10 (decision):** an empty `weekdays` on a price or surcharge row, with no public holiday, means every day: the fixture's surcharge says so, and the rule and the CHECK refuse an empty day set.
- **I10 (decision):** `block_reason` is cut to 200 (the CHECK), though the format allows 500. A reason with no date blocks from the cutover, a date with no reason blocks with reason `Import`. Better a block a person can lift than one lost.
- **I10 (decision):** adopting a profile keeps our number, so an old printed card of an adopted customer finds nothing by that number. §10.1's "nothing overwritten" and §10.2's "kept as they are" collide there; §10.1 wins. **Open question for the review.**
- **I10 (decision):** notes and consents need no `ImportEntityType`: a consent is its customer, kind and date (I2's note), a note part its profile, time and text. A note with no `created_at` takes the cutover, so a re-run finds it. Parts sit a millisecond apart, so they sort. `check` plans those already here `unchanged`. No schema change in this task.
- **I10 (deviation):** `price_lists` writes through the typed client inside the chunk, not `INSERT … SELECT`: a list is a tree of three tables grouped per band, a few rows at most. `wholeFile` steps (`resources`, `opening_hours`, `price_lists`, `benefit_providers`) take the whole file as one chunk, so a chunk never commits half an id.
- **I10 (deviation):** new rule `customer-data-surface-from-import` lets the tool read `customer-data/config` for `ANONYMISED_NAME` and `anonymisedCustomerNumber`'s shape, and nothing more. `sales-public-surface` admits `billing/number-pattern` for `isValidPattern`; `booking-rules.validate` and `price-list.rules` as P14 says. The anon number is written in SQL as `anon-<id>`, the same shape.
- **I10 (deviation):** `ImportStep` gains `wholeFile` and `prepare`, and `StepCounts` are `inserted`, `updated`, `refs`. `verify` is written per step for I13: by refs, or a count where a file has none; `consents` and `customer_notes` are only self-consistent there, since a row can write nothing, and I13 should decide what a stronger line is.
- **I10 (tradeoff):** a failure prints the file, the `seq` range, the SQLSTATE and the scrubbed Postgres message; `failureCode` holds `CHUNK_FAILED:<file>:<from>-<to>:<sqlstate>`. It says which chunk, not which row, against §8.1's "it says which rows". Finding the row needs the value Postgres quotes, which NFR-11 keeps out.
- **I10 (tradeoff):** a grant is asserted once at the start of a run, not per chunk: one that expires during a commit doesn't stop it half way.
- **I10 (downstream, I11):** add the three steps after `customers`, in `FORMAT_FILES` order, and empty `STEPS_OF_I11`. `resolvedTarget(entityType, column, sourceParam)` is the only way to a reference. `wholeFile` is not for bookings: an order may span chunks, so make its writes tolerate that. `test/utils/import-commit.utils.ts` has `loadableFixture()`, `miniFixture(n)`, `freshCentre(db)`; `WITHOUT_A_STEP` is computed, so the fixture picks up bookings as soon as the step exists, and those suites' counts will move.
- **I10 (downstream, I12):** refs are written for every source id, also a duplicate's; consents carry `importBatchId`; notes have no ref. `CustomerCardDto.importedAt` is the earliest ref, so deleting them clears it.
- **I10 (downstream, sport presets card):** `activities.ts` and `resources.ts` are isolated step files with their rules in `config-rules.ts`, so preset fields can follow there. None added here.
- **Sport presets T10 (decision):** `activities.csv` gains `sport`, `racket`; `resources.csv`'s `surface` is free text and gains `surface_name`. `check` writes `_sport_preset`, `_custom_racket`, `_surface`, `_surface_name`, outside the checksum, and the two steps write those. New warnings `SPORT_*`, `SURFACE_*`, dropped from a row that plans `adopt` or `unchanged`, which writes nothing. **I13:** a report's warning count now holds these on a first load: real fixture files carry them. **Profiles:** a `map` on `surface` still refuses an unmapped value at `adapt`; a profile that wants free text through drops the map. `IMPORT_COVERAGE` unchanged.
- **I12 (deviation from P13, §10.3):** a hash is taken only of a `customer_profile` ref, not "per ref". `tombstoneHash` names no entity type and `check` reads it for customer rows, so a booking's or a person's source id, hashed, would silently hide a different customer holding the same id in the old system. Every ref still goes.
- **I12 (decision):** "the profile's refs" means every ref of a row the person owns, reached by the `OWNED_ROWS` list in the step: profile, persons, memberships, bookings, orders, visits, past payments, passes, product memberships, ledger accounts, billing documents. Not a voucher: someone else may hold it. A ref has no FK, so that list is what reaches it. **I11, I14, I16:** a file that gets a ref of a new entity type adds its line; `credit_balance` and `debt` aren't there yet because their `entity_id` isn't decided.
- **I12 (deviation, §10.3 says by `target_id` and external id):** that finds the customer's own row and misses her consents and note text, whose `external_id` is null and `target_id` random. New stored generated column `import_staging.row.subject_id` = `btrim(raw->>'customer_id')`, readable by `bts_app` (the same class of value as `external_id`, and `raw` stays closed). So one erasure takes the person's rows in every batch. No change to `stage`.
- **I12 (deviation from P4):** a source's ids mean nothing under another source, so `bts_app` also gets `SELECT (id, source_id) ON import_batch`. Without it an erasure would delete another person's staged rows of a second source with the same id, and that person would then drop out of the commit in silence. Tested both ways.
- **I12 (deviation, design §15.1, I1's note):** `import_external_ref (centre_id, entity_type, entity_id)` is replaced by `(centre_id, entity_id)`. Under RLS the policy runs first and `enum_eq` isn't leakproof, so the type can't be an index condition: on real PostgreSQL as `bts_app`, with 500 000 refs, a seq scan of 67 ms per read, on the card and on every erasure; 0.14 ms with the new key. ERD Choice 126. PGlite's superuser can't show this. Same reason, two more indexes: `row (target_id)`, `row (batch_id, subject_id)`, because staging holds 600 000 rows on the first night, when `customer-anonymise` erases 200 per transaction under a 60 s limit (design §10.4). Measured at that size: 5 statements under 1 ms each, against 168 ms for the first single-statement form.
- **I12 (decision, beyond the design, the hole §10.3 leaves):** a restore carries tombstones written after the snapshot, as it does consents. §10.3 trusts the re-apply to write them again, and the re-apply needs a profile to hash. Someone the undone import created, and staff then erased in `prelive`, has no profile in the state before that import, so nothing could write them, and the re-import brought them back. The test `to before the import that created her` proves it. A tombstone of a source the restored state doesn't have, or has archived, is dropped: nothing could read it.
- **I12 (decision):** `commit` refuses with `REPORT_STALE` when a tombstone was written after the batch's check, unless the batch is `committing`, because `check` refuses that status and it would be stuck for ever. Erasure removes the rows it can name, but a check made before it holds plans for rows it can't. A person erased while a run is writing isn't covered: it holds the session lock and the erasure doesn't take it. Very unlikely at night in `prelive`, and stated here.
- **I12 (decision):** `check` and `commit` also refuse a batch of an archived source (`SOURCE_ARCHIVED`). I8 stopped only `stage`, so a batch staged before the archive could go on with no tombstones left to protect anyone. `archive-source` refuses while a batch of that source is `committing` or `failed` (`SOURCE_BUSY`).
- **I12 (decision):** `archive-source` writes `entityType: 'ImportBatch'` with the source's id as `entityId`, action `archive_source`. M23 bound the audit vocabulary to `ImportBatch`; a new audited entity means web keys and three verbs for one entry. No account on it, because no grant is asked for (P10).
- **I12 (decision, §12):** two dates. `purgedAt` marks staging and files gone, 30 days after `committedAt` for a `committed` batch, otherwise after `updatedAt`. The report goes separately when its `retainUntil` passes (120 days), so `reportDocumentId` can outlive `purgedAt`. `reportSha256` stays. Row and bytes go in one transaction with the bytes last: a failure rolls back and retries, and a missing file is no error.
- **I12 (decision, not in the plan):** the purge also removes staging rows and files of a batch that no longer exists. A restore takes back a batch staged after its snapshot, staging survives it (no FK, §8.3), and nothing else would ever delete those rows, personal data included. At once, with no date: they have no owner and no `stage` writes rows before its batch.
- **I12 (decision):** the purge runs for every centre whatever its status, including `prelive` and `suspended`, against §9's "every job skips it": it writes nothing a customer or a centre sees, and retention doesn't wait for an opening. It uses `ImportDb.platform`, because `bts_import` can't delete staging (P4). Not in `notifications:loop`.
- **I12 (deviation):** `ProfileMergeStep` count names are `importRefs` and `importedPayments`. `MergeOutcome` shows a fixed `MOVE_ROWS` list, so the dialog shows neither and no web copy changes; the numbers are in the preview, the answer and the audit entry.
- **I12 (tradeoff):** a batch staged before someone's erasure and re-checked afterwards can get `REFERENCE_UNKNOWN` on a row that names the erased person only indirectly (`booking_participants`, `due_parts` of her deleted booking). It blocks or skips by the file's class and says to stage again; a fresh stage gives the `tombstoned` chain. The erasure's staging delete wins over a tidy re-check.
- **I12 (open question, owner: hosting):** the repo holds no deployment config for any cron, so the daily `import-purge` entry (`node dist/cron/import-purge.js`) can't be added here. §22 already lists it with `bts_import` and the key.
- **I12 (downstream, G1):** every `ImportEntityType`-typed comparison under `bts_import` is a filter, never an index condition, for the reason above: `import_external_ref (source_id, entity_type, external_id)` is used on `source_id` alone under RLS. G1 should look at that in `resolvedTarget` and the plan pass on real PostgreSQL. PGlite and the owner hide it.
- **I12 (downstream, I13):** `verify`'s "credit of people erased here" is `check-summary.sql.ts`'s `erasedCredit`; unchanged. `revert`'s `assertErasuresReapplied` should expect tombstones to survive the restore, and a profile the import created to be simply gone. Add `archive-source` and the purge's date to the runbook; an archived source comes back unarchived if a restore goes behind the archive, so archive again.
- **I11 (correction of the plan, the design wins):** the plan says "until I14 a refund above 0 stays `unsupported`, and a test pins that", and I4's note says the same. It no longer holds: §7.4 landed with the Credit card (`RefundsService.importedOf`, `IMPORTED_MONEY`, `test/payments/credit-refunds.e2e-spec`). A cancel of a booking paid in the old system refunds to credit, `paymentId` null, `accepted`, whatever the target; only a centre with no company to document it answers `REFUND_UNAVAILABLE`. `commit-bookings.e2e-spec` pins both on a real import. **I14** has less to do than its task says: check what is left of its §7.4 line.
- **I11 (deviation from P7):** the step calls `postOpening` in `opening-postings.ts`, not `LedgerService.post`: a step is plain data bound with no DI (§7.7), and the service's method is that same `postLedger`. So P14's two admissions (`ledger-private`, `sales-public-surface`) are all the tool needs. `opening-postings.ts` holds only what is used today, because knip refuses the rest: `importedChargePosting`, `importedSettlementPosting`, `deltaPosting`. **I14** adds `openingCreditPosting` and `openingDebtPosting`.
- **I11 (deviation):** a fifth step file, `steps/booking-changes.ts`, for §5.3's changed row, §5.4's deletion and what both share with a new row (charge part, order status). `bookings.ts` would have been 500 lines. `ImportStep.prepare` now answers `StepCounts`, so a deletion counts in what a run wrote and "second run all zero" means what it says.
- **I11 (decision):** an order's id. A row of no source order has an order under its booking's id. A row with an `order_id` takes the order's ref, else the first row of that order in the batch. `prepare` writes this as `normalized._order_target` once per run with one set-based statement, since a per-row lookup is quadratic on 500 000 rows (staging has no index on `order_id`). A key starting `_` stays out of the checksum, and `check` rewrites `normalized`, so a re-check loses nothing. That makes `INSERT … ON CONFLICT (id) DO NOTHING` enough for an order spanning chunks, which a test forces with one row per chunk.
- **I11 (decision):** the charge part always says the order's sum by now, of every total line of its still-`imported` bookings, and is recomputed for each order a chunk touches. So a chunk boundary, a changed amount and a sibling moved by staff all read right, and a repeat writes nothing. A new part takes the next `seq`, past anything on the order, not 1. **I14:** `chargePartOf` and this step read an order's charge part as the lowest `seq` with purpose `charge`, so a debt written as a `charge` part on a history order would be taken for it by the next final load that brings a future booking to that order. Write debts so that can't happen, or make the read tell them apart.
- **I11 (decision):** the archived no-tier policy (§8.1) has a deterministic id, `md5('import-history-policy:' || centre_id)::uuid`. `ImportEntityType` has no value for it, and a marker column would be schema for one row. A re-run, a resume and a second batch find it by that id.
- **I11 (decision, §5.3's "cancellation posts the difference"):** a booking cancelled or no-show by the final load ends as the native write-down does: its charge share comes down to what is settled, so it owes nothing, and the settlement follows the file's `paid_amount`. A row with no `paid_amount`, or one the source deleted (§5.4), keeps what is settled. Played and short stays owed at `ends_at`: §5.3's debt, and `refusedForDebt` on the report counts it. No refund is written for a booking the old system cancelled: what it did with the money is the old system's, and the amount it reports as paid is what stays.
- **I11 (decision):** Benefit cards (§14): a played booking's use is confirmed, `cardsUsed` from `benefit_cards_used` or else `benefit_cards`, `coveredMinor` by the share of the booking's minutes, floored; no staff. A future one is declared, and the desk confirms it natively, posting then. A cancelled or no-show booking used no card, so it gets no use. A provider with no coverage of the activity reads as one card per booking, capped at the CHECK's 480 minutes. A changed row doesn't touch its use.
- **I11 (decision):** a booking counts as future by its source status, `upcoming`, not `_future`. `check` already refused the two contradictions, and §8.1 maps `cancelled` "at any date" and `no_show` to history, so `_future` adds nothing here.
- **I11 (decision, beyond §6):** new blocker `ORDER_OF_TWO_CUSTOMERS`, when a future booking shares a source `order_id` with another customer's booking. An order owes under its one `customerProfileId`, so that booking would owe, and be claimed, under the wrong person, silently. A past-only order may stay under its first customer, because it owes nothing. Also: an `amount` above the order line's CHECK (1 000 000 Kč) is `VALUE_NOT_ALLOWED` at `check`, by the row's class, instead of failing a chunk at midnight.
- **I11 (decision):** a past payment or visit changed in the source is `HISTORY_CHANGED_KEPT` with plan `unchanged`. P4 gives `bts_import` no UPDATE on `imported_payment`, and a visit is what happened. Without the rule the plan stayed `update` and nothing wrote it, with no word to anyone. The message now says "record", not "booking".
- **I11 (decision):** `findDeletions` gains `b.version = 0`, so the report no longer warns of a cancellation commit won't do: a booking touched here isn't cancelled by inference.
- **I11 (decision):** a visit with no `checked_in_at` reads as its booking's start, else midnight of its day in the centre's zone. Two rows of one person, booking and day are one `Attendance` (the live index), and both refs point at it.
- **I11 (decision):** a `past_payments.order_id` nothing knows links to no order and still loads. The record is "did I pay for that?", and that column is `ID`, not `ref`, so `check` doesn't test it.
- **I11 (tradeoff):** a changed row updates time, court, status, amount, paid, VAT and label, as §5.3 lists. A changed customer, activity, channel or `order_id` is not followed: `Booking` keeps them, and the ref's checksum moves on. Worth a line in the report some day.
- **I11 (tradeoff):** two imported bookings that swap courts between two loads fail the chunk with 23P01: the exclusion isn't deferrable, and they update row by row. §8.1's "if it does, the chunk fails, the batch is `failed`" covers it; the operator re-stages with one of them cancelled, or reverts. Also a chunk's failure message is not an answer to "which rows", as I10 noted.
- **I11 (deviation):** the evidence's check-in runs on a third, small batch with `cutoverAt` now and a booking 20 minutes on, because the fixture's future is 2030 and the real clock can't move on a real stack. The panel and money evidence use the fixture.
- **I11 (open question, for review):** the fixture's history and `past_payments` carry one record per booking, so `paidInSourceMinor` per order equals the booking's. An order with two bookings shows the order's sum on both panels, as the plan says ("by order"). It reads "Zaplaceno ve starém systému" on a booking, so W1 should check it doesn't read as that booking's own.
- **I11 (downstream, W1):** `ReceptionBookingDto.paidInSourceMinor` is required and nullable; `null` means no record, 0 is possible (a payment and its refund). `web/src/test/mocks/` updated. A history panel reads `state: paid`, settled 0, by I4's `payableMinorOf`; the G-M4 line is what says it was paid.
- **I11 (with I12, landed first):** `import_external_ref` now really holds `entity_type = 'order'` (only with a source `order_id`), `booking`, `visit`, `past_payment`, each `entity_id` the row's own id, as I12's `OWNED_ROWS` assumed. `erasure.e2e-spec` gains a test on rows the steps wrote: all those refs go, history stands, a payment record keeps only its sum.
- **I11 (downstream, I13):** `verify` lines for bookings, visits and past payments are per-ref only (`verifyByRefs`). §8.4's future and past bookings by resource, day, status and year, the bookings with no participant, the equity identity and `paidInSource` Σ are I13's. The identity holds in `commit-bookings.e2e-spec` on the whole fixture. Two refs of one visit share one row, so `verifyByRefs` counts ids, which is what it should. Revert: the history policy and the `_order_target` staging patch: the first is inside the snapshot, the second is rewritten by the next `check`.
- **I11 (downstream, runbook):** a `commit` that adds bookings posts per order in the chunk: 5 000 future bookings mean about 10 000 ledger transactions at a few ms each, as §7.1 budgets. G1 measures it.
