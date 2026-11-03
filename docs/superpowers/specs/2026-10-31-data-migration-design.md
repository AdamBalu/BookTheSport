# Data migration — design (2026-10-31)

Card: none yet (`.wiki/open-questions.md` "Import tooling has no feature card"; `/change-request` creates `data-migration`, see the card update at the end). Effective fidelity: **strict** (`CLAUDE.md`). ERD: `docs/erd.md` (Approved 2026-10-29), diagram 6 and the import notes. Spec: **XC-27**, with XC-2, XC-6, XC-7, XC-10, XC-14, XC-16, XC-17, XC-20, XC-25, XC-26, AUTH-5, CUS-4, GDPR-1–4, PLT-3.

Designs this one builds on and never redesigns: `2026-10-30-platform-administration-design.md` (snapshots, restore, suspension; "platform §n"), `2026-10-29-accounts-sign-in-design.md` (the claim; "accounts §n"), `2026-10-30-customers-design.md` (duplicates, merge steps; "customers §n"), `2026-10-31-customer-data-gdpr-design.md` (erasure steps, §7.4; "GDPR §n"), `2026-10-31-payments-design.md` (ledger; "payments §n"), `2026-10-31-notifications-design.md` ("notifications §n"), `2026-10-30-check-in-design.md`, `2026-10-30-pricing-design.md`. ADRs: ADR-0005, ADR-0007, ADR-0008, ADR-0033, ADR-0034.

**Where it amends an earlier design, §15 says so and why.**

**Dependency.** T1–T9 can start now. Money and holdings load only once their tables exist: see §7.7. The first live centre starts on complete version 1 (spec §9), so nothing here ships partly useful to a customer.

## 1. Intent, goals, non-goals

**Intent.** A centre leaves its old system on a Saturday night and opens on ours on Sunday morning with its customers, credit, passes, debts and bookings, every total agreeing with what the old system said. Nobody gets an e-mail because of the move. Customers sign up later with the same e-mail and find their profile, with no duplicate. If it goes wrong before opening, the centre goes back to where it was.

**Assumptions held throughout.**
- A source export is whatever a centre can hand over, typically CSV or XLSX. Nothing assumes access to any vendor's database, API or schema, and no vendor is contacted. Spec §11 item 11 stays open and blocks nothing: the first mapping profile is written from the first real file.
- No other product's code, text or UI is copied. Our format, wording and report are our own.

**In scope**
- The canonical format, the mapping step from a source file, staging, the dry-run report, commit, re-runs, undo, verification, go-live, retention.
- The seams credit, passes, vouchers and payments must fill.
- A streaming snapshot (a prerequisite, §8.3).

**Out of scope**
- A console screen, upload UI or wizard (PLT-4, P9; §2.1).
- Audit history from a source system (centre-administration design §7).
- Camps, children and health data from a source system (§13).
- Automatic adapters per vendor. A mapping profile per source file is enough until a second centre brings the same system.

## 2. The decisions

| # | Question | Decision |
|---|---|---|
| 1 | Who runs it in v1 | **A platform-operator CLI** in the api image. No upload route, no console. §2.1 |
| 2 | Format | One UTF-8 CSV per entity plus `manifest.json`. A declarative mapping profile turns any CSV or XLSX into it. §3 |
| 3 | Staging | **Yes**: one generic table in schema `import_staging`, outside the ERD and outside snapshots. §5 |
| 4 | Idempotency | `ExternalRef` plus a checksum per row. Natural-key adoption for what already exists. §5.3 |
| 5 | Dry run | `import check` writes an XLSX a non-technical person can act on. **It holds no personal values:** file, row, source id, column, problem, what to do. §6 |
| 6 | Failure | Chunked and resumable. Undo is the `pre_import` snapshot, valid only until the centre goes active. After that, fixes go forward. §8 |
| 7 | Tenancy | Commit runs as a new role `bts_import` under forced RLS with `app.centre_id` set. Exactly one centre per batch. §4 |
| 8 | No e-mail | The importer has no path to the outbox or to Keycloak, and commits only into a centre the jobs skip. §9 |
| 9 | State during import | A new `CentreStatus.prelive`: staff can sign in and check, customers cannot, and every job skips it. **Decided (Owner delegated, 2026-10-31).** §8.5 |
| 10 | Money | Open positions only enter the ledger, at cutover, against `migration_equity`. Past payments are a read-only record, never `Payment` rows. §7 |
| 11 | Erased stay erased | Keyed-hash tombstones of the source id and e-mail. **Decided (Owner delegated, 2026-10-31),** flagged for the lawyer's review before the first live migration. §10.3 |
| 12 | Retention | Source files and staging: 30 days after commit. Report: 120 days after the check. Totals: kept. §12 |

### 2.1 Why a CLI

v1 is a handful of migrations, each run by someone from the platform team with the centre on the phone. Compared with a console screen, the CLI needs no large-file upload route, no progress UI, no gap drawings for a dozen states and no new attack surface on a public host, and it runs long without an in-process job in a web replica. What it costs: only an operator can run it, which is the honest v1 anyway. A console (PLT-4) can later call the same services.

**Commands** (`npm run import -- <command>`; entry `src/import/cli/import.ts`, built on the `runTask` pattern with its own root module so no api lifecycle hook runs in the CLI process):

| Command | Does | Needs |
|---|---|---|
| `adapt --profile <json> --in <dir> --out <dir>` | Source files → canonical CSVs. No database, no centre. | |
| `stage --centre <slug> --source <label> --grant <id> --dir <canonical>` | Creates the batch, stores the encrypted files, loads staging. | live grant |
| `check --batch <id>` | Normalises, validates, plans, writes the report. Touches no live table. | live grant |
| `commit --batch <id> --report <sha8> --accept-skips <n>` | Snapshot, then writes. Resumes when re-run. | live grant, centre not `active`, report current |
| `verify --batch <id>` | Compares live tables with the source totals; writes `reconciliation`. | live grant |
| `revert --batch <id>` | Suspends if `prelive`, restores the `pre_import` snapshot, marks `reverted`, returns the centre to `prelive`. | live grant, centre never active since |
| `golive --centre <slug>` | Runs the gate (§8.6), then `active`. | |

**`--report` and `--accept-skips`** stop a commit against a stale check: the sha prefix must be the latest report's, and `n` must equal its skip count. A centre's approval of the report happens outside the tool, and the operator records it in the support case.

### 2.2 Who may touch the data (XC-20)

XC-20 says a platform admin sees no customer data unless the centre admin grants it. A CLI operator handles the raw file, so:

- `stage`, `check`, `commit`, `verify` and `revert` refuse without a **live `SupportGrant`** of this centre (approved, not revoked or declined, `validUntil` in the future). This is the existing grant, approved by the centre admin in the existing screen, at most 72 h. A migration uses one per working session.
- `ImportBatch.supportGrantId` and `startedByAccountId` (the grantee) record it. Each command writes an `AuditLogEntry` (`entityType ImportBatch`, `actorKind import`, counts only), so the centre's own audit log shows what support did.
- A processing contract covering migration must exist first (XC-17, spec §11 item 10). This is a checklist item, not a code check.
- Honest limit: anyone with a production shell can bypass a CLI check. The check makes the normal path right and the record complete; it is not a boundary against the operator.

## 3. The canonical format

### 3.1 Shape

- A folder: `manifest.json` plus one CSV per entity. UTF-8, comma, RFC 4180, header row with our column names. No BOM needed; one is tolerated.
- **Unknown columns are refused**, so a source's password hash or card token cannot ride along. Empty cell = absent.
- **Dates:** `YYYY-MM-DD`. **Instants:** ISO 8601 with an offset, or local `YYYY-MM-DDTHH:mm` read in the centre's timezone. A local time that does not exist on a DST day is a blocker; an ambiguous one takes the first occurrence with a warning.
- **Money:** a decimal string in major units with a dot (`1234.50`), parsed without floats to minor units (NFR-9). More decimals than the currency allows is a blocker. Currency comes from the centre; a `currency` column that differs is a blocker (ADR-0046).
- **Ids:** `id` is the source's own, any string up to 200 characters, stable across exports. References use the same strings (`customer_id`, `resource_id`).
- JSON from XC-27 is not built: nothing needs nesting, since child rows are their own files. Add it if an adapter ever asks.

**`manifest.json`:** `formatVersion`, `sourceLabel`, `exportedAt`, `cutoverAt`, `defaultVatBp`, `actingStaffMemberId` (§3.4), `fullExport` (§5.4), and `controlTotals`, the figures the centre reads **from the old system's own screens**, not from the export: customers, future bookings, total credit, total debts, active passes, remaining voucher value. Absent totals are allowed; the report then says "not independently confirmed".

**Where it lives (new):** `api/src/import/format/` is a pure declaration of every file (columns, types, required, class, order). The validator, the templates and the format reference are all generated from it, so they cannot drift. `npm run import -- templates` writes `docs/import/` (templates and a Czech and English field guide), which is what XC-27 means by "we publish our own templates".

### 3.2 Getting from a source file to canonical (the "adapter")

A **mapping profile** (`api/import-profiles/<name>.json`, committed, holding no data) declares: file and sheet, encoding (Czech Excel exports are often Windows-1250), delimiter, decimal comma, date formats, canonical column ← source column or fixed value, and value maps (`"Zaplaceno" → paid`). `adapt` applies it with `csv-parse`, `iconv-lite` and `exceljs` in streaming mode (new dependencies), and refuses an unmapped value rather than guessing.

A profile covers almost everything a spreadsheet export needs. A rare source needing logic gets a small pure transform function beside its profile. **The source's columns stop here:** everything past `adapt` knows only our format. `ImportSystem.clubspire` stays in the approved enum and is used only if a centre actually hands over such an export.

### 3.3 Files and dependency order

Commit runs in this order. **Class** says what a bad row may do: **M** must load (a bad row blocks the commit), **S** may be skipped once accepted. "Needs" says which card's tables a step waits for; see §7.7.

| Stage | File | Target | Natural key for adoption | Class | Needs |
|---|---|---|---|---|---|
| A config | `centre_settings.csv` | `CentreSettings`, the importable subset (§3.4) | one row | M | |
| | `company.csv`, `number_series.csv` | `CentreCompany`, `NumberSeries` | kind | M | payments |
| | `activities.csv` | `Activity` | name | M | |
| | `resources.csv` | `Resource`, `ResourceActivity` | name + activity | M | |
| | `add_ons.csv` | `AddOn` | activity + name | S | |
| | `opening_hours.csv`, `opening_exceptions.csv`, `closures.csv` | `OpeningSchedule` + `OpeningHours`, `OpeningException`, `ResourceClosure` | scope + date | S | |
| | `customer_groups.csv` | `CustomerGroup` | name | M | |
| | `price_lists.csv` | `PriceList` (draft) + `PriceRow`, `PriceCell`, `Surcharge` | name | S | |
| | `benefit_providers.csv` | `BenefitProvider`, `BenefitCoverage` | name | M | |
| | `products.csv` | `Product`, `ProductPassItem` | kind + name | M | passes |
| | `discount_codes.csv` | `DiscountRule`, `DiscountCode` (remaining uses) | code | S | passes |
| B people | `customers.csv` | `CustomerProfile` + `self` `Person` | e-mail (§10.1) | M | |
| | `consents.csv` | `ConsentRecord` | append-only | S | |
| | `customer_notes.csv` | `CustomerNote` | append-only | S | |
| | `group_memberships.csv` | `CustomerGroupMembership` | profile + group + from | M | |
| C holdings | `passes.csv` | `Pass`, `PassAllowance`, opening `PassUse` | none | M | passes |
| | `memberships.csv` | `Membership` + its group membership | none | M | passes |
| | `gift_vouchers.csv` | `GiftVoucher` (hash) | code hash | M | passes, payments |
| D bookings | `bookings.csv` | `Booking`, `Order`, `OrderLine`, `OrderDuePart`, `BookingParticipant`, `BookingEvent`, `BenefitCardUse` | none | future M, past S | |
| | `visits.csv` | `Attendance` (`method imported`) | booking + day | S | |
| E money | `debts.csv` | `Order`, `OrderLine`, `OrderDuePart`, opening posting | none | M | payments |
| | `credit_balances.csv` | opening posting on `customer_credit` | profile | M | payments |
| | `past_payments.csv` | `ImportedPayment` | none | S | |
| F closing | `billing_documents.csv` + optional `billing_pdfs/` | `BillingDocument`, `Document` | number | S | payments |
| | (none) | `NumberSeries.nextNumber`, the customer number sequence (§10.2) | | | |

Only `customers.csv` is required. A centre that has no credit sends no file.

**The main columns** (the field guide has every one):

- `activities.csv`: also `sport`, `racket`; `resources.csv`: `surface` as free text, `surface_name` (sport presets design §11).
- `customers.csv`: `id`, `first_name`, `last_name`, `email`, `phone`, `language`, `customer_number`, `date_of_birth`, `created_at`, `last_visit_at`, `blocked_at`, `block_reason`, `anonymised_at`. Names are plain text, 1–100 characters. A one-word source name goes in `last_name` with an empty `first_name`. A row with no name at all is blocker `NAME_MISSING`, unless `anonymised_at` is set.
- `bookings.csv`: `id`, `order_id`, `customer_id`, `resource_id`, `activity_id`, `starts_at`, `ends_at`, `status` (`played`, `upcoming`, `cancelled`, `no_show`), `channel` (`online`, `desk`), `amount`, `paid_amount`, `vat_bp`, `label`, `created_at`, `benefit_provider_id`, `benefit_cards`, `benefit_cards_used`. **`paid_amount` is required on future bookings.**
- `credit_balances.csv`: `customer_id`, `balance`, `as_of`. `debts.csv`: `id`, `customer_id`, `booking_id`, `amount`, `due_at`, `kind` (`charge`, `fee`), `label`. `past_payments.csv`: `id`, `customer_id`, `order_id` or `booking_id`, `paid_at`, `amount`, `method_label`, `reference`.
- `passes.csv`: `id`, `product_id`, `customer_id`, `activity_id`, `valid_from`, `valid_until`, `uses_total`, `uses_remaining`, `minutes_per_use`, `value_per_use`. Holding several activities is several rows with one `id`.
- `gift_vouchers.csv`: `id`, `product_id`, `code`, `face_value`, `remaining_value`, `valid_until`. **The only file with a secret:** the code is hashed at `check`, and its staging row keeps the hash and last four only.

### 3.4 Rules that apply across files

- **Adopt, then create.** A config row with no `ExternalRef` adopts the live row with the same natural key, else it is created. So the normal path for a small centre is: the admin sets up courts and hours by hand, and `resources.csv` merely maps old ids onto them.
- **Created activities, resources and groups land archived; price lists land as drafts** (Choice 18). The review flow (open question) needs no new UI: in `prelive` the admin reviews them on the existing screens, using the existing restore and publish routes. A retired court stays archived with its history. The go-live gate refuses a future booking on an archived resource.
- **Settings:** `holdMinutes`, the late-cancel fields, `maxCourtsAtOnce`, `checkInMode`, `reminderLeadHours`, `anonymiseAfterMonths`. The importer calls the same pure validators as the DTOs. That closes the customer-booking note that "deposit > 0 while the rule is on" lives only in a DTO.
- **Acting staff.** `CustomerNote.authorStaffId` and the three-part block CHECK need a staff member. `manifest.actingStaffMemberId` names the centre admin who approved the grant, and imported notes start "Import: ". *Alternative rejected:* nullable author, which would touch every reader of a note for a label.
- Notes over 500 characters split into parts in order.

## 4. Tenancy: one batch, one centre

- `ImportSource`, `ImportBatch`, `ExternalRef`, `ImportedPayment`, `ImportTombstone` are ordinary forced-RLS tenant tables with `centre_id`.
- **New role `bts_import`:** NOLOGIN, **no BYPASSRLS**, a member of `bts_app` (so it holds exactly the runtime's table rights), plus `SELECT, UPDATE` on the staging table. `bts_platform` may `SET ROLE` to it. Provisioned outside migrations like `bts_customer_search` (ADR-0059): `docker/postgres/init/01-roles.sql` and the production checklist.
- **`ImportDb.step(centreId, fn)`** (`src/import/db/`, on the platform client): opens a transaction, `SET LOCAL ROLE bts_import`, `SET LOCAL app.centre_id`, and runs one chunk. Forced RLS therefore refuses a row of another centre even if the SQL is wrong, since WITH CHECK fires on insert. The tests prove it with a deliberately wrong row.
- **Why not `bts_platform`:** BYPASSRLS would make tenancy a matter of every `WHERE`. **Why not `app.platform_restore`:** that switch lifts the history guard, and an import never updates history. The trigger `booking_imported_history_immutable` is `BEFORE UPDATE OR DELETE`, so inserts of `imported_history` already pass, and re-runs cannot alter one.
- Staging itself is loaded by the platform client (rows tagged `centre_id`, `batch_id`) and read by `bts_import` under an RLS policy on the same setting.
- Every staged reference resolves through staging or `ExternalRef` **of this source**, never as a raw uuid from a file. A file naming another centre's id finds nothing and is reported as an unknown reference.
- One data job per centre: commit and revert take the existing `centre-data:<id>` advisory lock.
- `IMPORT_COVERAGE` (§14) and the existing "every tenant table is in the exporter's set" invariant cover the new tables. `import_staging` is not `public`, so the snapshot catalog skips it by construction; a test pins this.

## 5. Staging, checking, re-runs

### 5.1 Why staging

A dry run has to see cross-file problems (a booking of a customer who failed, two customers with one e-mail) over 500 000 rows without touching live tables, and set-based SQL can do that once rows are in the database. ADR-0007 already chose it.

### 5.2 The table

One generic table, `import_staging.row` (hand SQL, outside the Prisma schema, migration-managed):

`batch_id, centre_id, entity_type, seq, file, row_no, external_id, raw jsonb, normalized jsonb, target_id uuid, checksum, plan (create|adopt|update|unchanged|skip|tombstoned), problems jsonb`

with a primary key on `(batch_id, entity_type, seq)` and an index on `(batch_id, entity_type, external_id)`.

- `stage` streams each CSV in chunks of 2 000 rows using the `jsonb_populate_recordset` pattern of `restore.service.ts` (no COPY: it works the same on PGlite and needs no new dependency). `target_id` is a uuid v7 made in Node.
- `check` runs in passes: row rules in TypeScript (types, formats, `normalizePhone`, `normalizeEmail`, value lists), cross-row rules as SQL (duplicates, unknown references, overlaps, holdings), then the plan against `ExternalRef`, tombstones and live rows.
- **Reuse, not a second copy:** `normalizeEmail` (`src/identity/user-account.service.ts`), `normalizePhone` (`src/customer/phone.ts`), the settings validators, `validatePriceListBody`. `normalizePhone` throws a Nest exception; a thin pure wrapper turns this into a problem code.

### 5.3 Idempotency

- `ExternalRef` is unique on `(source, entity type, external id)`; `checksum` is the sha256 of the normalised row.
- **Re-run plan per row:**
  - Ref exists, checksum same → `unchanged`, no write.
  - Ref exists, target merged → follow to the survivor (`mergedIntoId`); the merge step re-points refs anyway (§10.4).
  - Tombstone matches → `tombstoned`, never written, counted (§10.3).
  - Ref exists, checksum differs → by owner:

| Target | On a changed source row |
|---|---|
| `imported_history` booking | Never updated (the trigger forbids it). Reported as "changed in the old system, kept as imported". |
| `imported` future booking, untouched since import (`version` 0) | Updated directly: time, resource, status, with no mail and one `status_changed` event (`actorKind import`) on a status change. A changed amount, paid sum or cancellation posts the difference: `order_adjustment`, and `imported_settlement` with opposite signs. Played by the final load, it stays `imported` (the guard forbids becoming history) with status `completed`; if the source still shows it unpaid, that is a debt, as for a native booking, and the report counts it. |
| Profile unclaimed and untouched (`updatedBy` null) | Updated. |
| Profile claimed or edited by staff | **Ours wins**; reported. Missing contact fields are filled, nothing overwritten. |
| Config after adoption or admin edit | Ours wins; reported. |
| Money (credit, voucher, debt) | **Delta posting** when the account has only `opening_balance` entries (§7.2). Any other entry → blocker: resolve by hand. |
| Pass allowance | Delta as an `opening_balance` `PassUse` when no `booking` use exists; otherwise blocker. |

- Order lines, due parts, participants and events belong to their booking and have no refs of their own. An order gets a ref only when the source gave an `order_id`.
- Several source ids may map to one row (a duplicate within the source, §10.1; Choice 13).

### 5.4 Two passes

Checksums make a **delta** free, so a migration is two runs of the same commands:

1. **First load**, days before: everything, into `prelive`. Staff review and train on real data.
2. **Final load**, the cutover night: a fresh full export after the old system is frozen. Only changed rows write.

With `manifest.fullExport = true`, a ref no longer in the export is a row the source deleted: a future booking becomes `cancelled` (no mail), a customer stays with a warning, a money row is a blocker. A partial export (`false`) never infers a deletion.

## 6. The report

`check` writes one XLSX as a `Document` (`kind import_report`, `sensitivity internal`, `retainUntil` §12) and to the working directory, in the centre's default language, cs or en. Everything is written with `exceljs` string cells, so a value starting with `=` is never a formula.

**It holds no personal values.** It cites file, row number, source id, column and problem. The person acting on it opens their own export at that row. So it can go to the centre by ordinary mail, outlives the raw data, and needs no XC-20 thought of its own. A source id is meaningless without the old system. The console output and logs follow the same rule (NFR-11), and a canary test scans them.

**Sheets**

1. **Souhrn / Summary:** the verdict in one line ("Lze spustit: ano / ne, 14 věcí k opravě"), then per entity: rows in file, new, adopted, updated, unchanged, skipped, blocked.
2. **Co opravit / Fix before import:** blockers. Commit is refused until there are none.
3. **Co se nepřenese / Will not be moved:** skips. Commit needs them accepted by count.
4. **Upozornění / Worth knowing:** rows imported with an adjustment.
5. **Peníze / Money:** source total against what would open, per kind, with any `controlTotals` beside it.
6. **Po spuštění / After go-live:** what the move will cause, so nothing surprises the centre:
   - reminders that will go out in the first 24 h;
   - student-status notices due in the first 14 days;
   - profiles the first night's job would anonymise (GDPR §7.4);
   - customers who will be refused online booking for a debt (BKG-13);
   - duplicate pairs reception will see (same phone, CUS-4);
   - customers with no e-mail, who cannot claim automatically.

Rows with one problem code group under one heading, with the row list beneath, so 1 200 bad phones read as one job.

**Severity:** **blocker** (nothing commits), **skip** (the row does not load; accepted by count), **warning** (it loads, adjusted). A class M row (§3.3) can never be a skip. **A row of open money (credit, debt, voucher, a paid future booking) is never dropped.**

**Copy is one template per code, in plain language, each saying what to do.** Examples (binding wording in `src/import/report/messages.ts`, cs and en):

| Code | Severity | Text |
|---|---|---|
| `PHONE_INVALID` | warning | "Telefon nejde přečíst. Zákazník se přenese bez telefonu. Pokud ho máte správně, opravte ho ve staré evidenci." |
| `EMAIL_SHARED_DIFFERENT_NAMES` | warning | "Tento e-mail má víc lidí. Dostane ho řádek {row}, který má nejnovější návštěvu. Ostatní se přenesou bez e-mailu. Chcete to jinak? Upravte e-mail v souboru." |
| `NAME_MISSING` | blocker | "Chybí jméno. Doplňte ho, nebo řádek odstraňte." |
| `CUSTOMER_UNKNOWN` | blocker on M, skip on S | "Odkazuje na zákazníka, který v souboru customers není." |
| `BOOKING_OVERLAP` | blocker | "Dvě budoucí rezervace stejného kurtu se překrývají (řádky {a} a {b}). Jedna z nich musí pryč, jinak by platila obě." |
| `RESOURCE_UNKNOWN` | blocker | "Kurt {id} tu není. Přidejte ho do resources, klidně jako už nepoužívaný." |
| `STATUS_UNKNOWN` | blocker | "Stav rezervace nepoznáváme. Doplňte ho do mapování." |
| `CREDIT_NEGATIVE` | blocker | "Kredit nemůže být záporný. Pokud zákazník dluží, patří to do souboru debts." |
| `PASS_REMAINING_ABOVE_TOTAL` | blocker | "Zbývá víc vstupů, než permanentka měla." |
| `CONSENT_WITHOUT_DATE` | warning | "Souhlas nemá datum, proto se nepřenese. Zákazník bude veden bez marketingového souhlasu." |
| `HOLD_NOT_MOVED` | skip | "Rezervace čeká na platbu. Nepřenese se: ve starém systému ji dokončete nebo zrušte." |
| `ROW_ERASED_HERE` | none, count only | "{n} lidí bylo u nás smazáno na jejich žádost, proto se znovu nepřenesou." |

## 7. Money

### 7.1 The boundary

**The ledger holds what is open at cutover, never the past.** Three rules follow:

- Nothing that happened before the cutover posts, so 500 000 past orders add no ledger rows and the "charged through this system" meaning of `revenue` (payments §2.1) survives.
- Past money never appears in "Platby dne", never reaches a refund walk and never gets a gateway refund, because **it never becomes a `Payment`**.
- Every balance stays a sum of entries (XC-10), and every transaction sums to zero (the deferred trigger). All opening postings go through `LedgerService` with the step's transaction, not bulk SQL, so the guards and `version` apply as to anything else. At 20 000 accounts that is a few minutes, which is acceptable.

### 7.2 Postings

`migration_equity` is the ERD's system account (payments §2.1 must list it). Debit is positive.

| Source position | Kind | Dr | Cr | Note |
|---|---|---|---|---|
| Customer credit `C > 0` | `opening_balance` | `migration_equity` | `customer_credit` | 0 posts nothing; negative is a blocker, so the "credit never below 0" guard can never fire. |
| Debt `D > 0` | `opening_balance` | order, on the imported due part | `migration_equity` | The order is the booking's, or a new one with an `imported` line. |
| Voucher remaining `V` | `opening_balance` | `migration_equity` | `gift_voucher` | Waits for passes-memberships-vouchers. |
| Future booking, total `T` | `order_charge`, the native `bookingConfirmed` | order | `revenue` | Same as any confirmation, so a later cancel or move posts natively. |
| Future booking paid `S` in the old system | `imported_settlement` (**new kind**, a settled kind) | `migration_equity` | order, per part and booking | So `settledByBooking` reads `S`: it shows paid, and a cancel refunds. |

**Delta on re-run:** a second `opening_balance` for the difference, only while the account has nothing else (§5.3). The sum stays the source figure, and nothing is ever overwritten.

**Check that always holds:** Σ `migration_equity` = Σ credit + Σ vouchers + Σ future settled − Σ debts (debit positive). `verify` asserts it to the crown.

### 7.3 What a read then says

- **Past booking, no debt:** its order has no account. Payments §2.2 already reads this as settled 0 and owed 0, so **no played history becomes a debt**. `OrderStatus` follows native: `open`, or `cancelled` when every booking ended and no fee part exists (`endedOrderWhere`); `settled` is never written. No due part is written for it.
- **Past booking with a debt:** the source's `debts.csv` row names it. It lives on that order, due at `due_at`, and is found by `owedPastDueOf` like any other. Paying, waiving and write-off work unchanged.
- **Imported debt blocks online booking** like any debt (BKG-13). That is correct and is why the report counts it first.
- **Binding fix in code: `TOTAL_LINE_KINDS` and `PRICE_LINE_KINDS` omit `imported`** (`src/sales/orders/order-lines.ts`), so today an imported line sums to 0: an imported booking would read as free and a move would reverse nothing. Both gain `imported`, and T6 proves total, move and cancel on such a booking. The `reversal` CHECK already allows the negative amount.
- `CustomerBookingsReader.originOf` treats a fee part's line by kind. An imported `fee` debt line reads as `cancellation_fee` with its own label; a test pins the wording to the label.

### 7.4 Refunds of money paid in the old system

An imported future booking cancelled after go-live has settled money with no `Payment`. The refund walk (payments §2.7) goes "per payment". **Binding for payments:** `imported_settlement` money refunds **to credit only**, whatever the policy's target says, written as a credit-target `Refund` with `paymentId` null, `accepted` at once. The cancel dialog says so. *Why:* we hold no card token or transaction, and the old gateway may be closed. A centre that wants cash back uses the existing payout rule (CRD-5) once credit exists. Until the credit card lands, the ledger part works, and spending it waits (§7.7).

### 7.5 Past payments

`past_payments.csv` loads into **`ImportedPayment`**: a read-only, tenant-scoped, append-only record (profile, optional order, paid at, signed amount, method label, reference). It has no ledger link and no Payment link.

- **Why at all:** "did I pay for that?" must be answerable after the old system is switched off, and the customer's copy (GDPR-1) must contain it.
- **Why not `Payment`:** §7.1. **Amends payments §7.8** ("Payment history is not imported"), which meant `Payment` rows and stays true in that sense.
- **Read:** the booking panel's existing imported state (drawn: "Cena z původního systému", "Importovaná historie, jen ke čtení") gains one line, "Zaplaceno ve starém systému", when a record exists (gap G-M4). The reception calendar's panel route gains `paidInSourceMinor: number | null`.
- **Reconciliation:** Σ per file against `controlTotals` and against the file itself.
- **Legal documents** stay `BillingDocument` (§3.3, F): an imported document keeps its source number and has no series or order (ERD). A payment record is not a receipt.

### 7.6 Number series and passes

- `NumberSeries.startNumber`, `pattern`, `year` come from the file; `nextNumber` only goes up (trigger). Closing stage sets it above the highest imported number of the same pattern. The restore keeps the higher value (payments §7.7).
- `opening_balance` `PassUse`: `-(total − remaining)` when the total is known; otherwise granted = remaining and no use (ERD). `valuePerUseMinor` from the source, else 0. Whether a pass with value also opens a ledger position is the passes card's posting; §7.7 binds it.
- Group memberships load `source imported`, dates as they are, no validity computed (pricing design). Overlaps per profile and group are resolved at check (the longer wins, warning), or the exclusion would fail. `GROUP_MEMBERSHIP_MANAGED` and "imported counts as verified" (check-in design) already handle them.

### 7.7 What waits, and how it cannot be forgotten

Steps are a fixed ordered array, `IMPORT_STEPS` (`src/import/steps/import-steps.ts`), the same pattern as `PROFILE_MERGE_STEPS`: each has `entityType`, `file`, `check`, `commit`, `verify`.

| Waits for | Steps | Until then |
|---|---|---|
| **Payments** (ledger, company, series, documents) | `credit_balances`, `debts`, future-booking postings, `company`, `number_series`, `billing_documents` | See below |
| **Credit** | Nothing to load: `customer_credit` is payments §2.1. Credit adds spending, expiry and the erasure blocker. | The balance reads, and cannot be spent. |
| **Passes-memberships-vouchers** | `products`, `discount_codes`, `passes`, `memberships`, `gift_vouchers` | See below |

- A format file with no step yet is declared `pending` in `src/import/format/`. `check` still validates its rows and reports the totals, so a centre's data can be tried today. **`commit` refuses with "This export has credit, and this release cannot load it yet"**: never a silent drop.
- **Binding for each card:** its import step is part of its definition of done, and its plan cites this section. `IMPORT_COVERAGE` (§14) fails when a new table is unclassified, so a card cannot skip the decision.
- `LedgerTransactionKind` gains `imported_settlement`, and `TOTAL`/settled kinds include it, in the payments card (T1 of that plan), since the enum has no table yet.

## 8. Commit, failure, undo, go-live

### 8.1 Commit

1. Preconditions: live grant; centre `prelive` or `suspended`, never `active`; report current; skips accepted; no blocker; no `pending` step with rows; schema fingerprint unchanged since `check`.
2. Take a `pre_import` snapshot and wait until `ready`. Snapshot failure stops everything; nothing has been written. Store its id on the batch.
3. Status `committing`. Run the steps in the §3.3 order. **Every step works in chunks of 10 000 staged rows, each its own transaction** (`ImportDb.step`), written as one set-based statement per target table: `INSERT … SELECT … FROM import_staging.row`, plus the `ExternalRef` rows in the same transaction. `synchronous_commit` off per chunk, because a chunk is repeatable.
4. `ImportBatch.progress` records step and last `seq`, in the chunk's transaction.
5. Status `committed`; the audit entry with counts.

The two-mode split in the ERD notes (one transaction when small, chunks when large) is dropped: **one path, always chunks**, and the snapshot is the atomicity. Only one path gets tested.

**Written once per booking** (D): `Order` when new, an `imported` `OrderLine` (`quantity 1`, the source amount, `vat_bp` or `manifest.defaultVatBp`, `label`), a charge `OrderDuePart` **only for a future booking**, one **`BookingParticipant` with the booker's `self` person** (the known requirement from QE; a check-in view would otherwise read `checkedIn null`), one `BookingEvent` (`created`, `actorKind import`, `details { batchId }`, `createdAt` the source's), `qrToken` freshly random (**never the source's**), `pricingTrace` null, `createdByStaffId` null.

**Mapping a booking:**

| Source | Stored | Origin |
|---|---|---|
| `ends_at ≤ cutoverAt`, played | `completed` | `imported_history` |
| `no_show` | `no_show` | `imported_history` |
| `cancelled` (at any date) | `cancelled` | `imported_history` |
| `ends_at > cutoverAt`, paid in full | `confirmed_paid` | `imported`, under XC-7 |
| `ends_at > cutoverAt`, not paid in full | `confirmed_unpaid`, `payLater` true, due at `ends_at` | `imported`, under XC-7 |
| On hold or waiting for payment | not imported (`HOLD_NOT_MOVED`) | |

- A booking under way at the cutover counts as future. `check-in` and the completion sweep treat it normally.
- A past `upcoming` or a future `played` is a blocker: the source and the cutover disagree.
- **Overlaps:** history may overlap (Choice 15). Future bookings are checked at `check` by a staging self-join and against live rows, so the constraint never has to refuse at commit. If it does (a staff test booking in between), the chunk fails, the batch is `failed`, and it says which rows.
- **Cancellation policy (`cancellationPolicyId` is required):** history → one archived version per centre with no tiers, created by the importer, so no history row depends on a real rule. Future → **the centre's current version** (architect's call 3).
- **Strikes:** imported events never carry `limitStrike` (architect's call 4; amends Choice 15).

### 8.2 Partial failure

| When | What happens | What the operator does |
|---|---|---|
| Row problems | Known at `check`; commit never starts. | Fix the file, `stage` again. |
| A chunk fails (constraint, connection, crash) | Earlier chunks stay. Batch `failed` with `failureCode` and step. Centre stays closed. | Fix the cause and `commit` again: it resumes from `progress`; refs make repeats harmless. Or `revert`. |
| The process dies | Same; a re-run with status `committing` resumes. | `commit` again. |
| `verify` disagrees | Nothing changes; go-live refuses. | Explain the difference, fix it, or `revert`. |
| Wrong after go-live | No undo. | Forward fixes: another batch (§5.3 rules), staff tools. |

### 8.3 Undo through the snapshot, and what that needs first

**Undo is restoring the `pre_import` snapshot (ADR-0007, Choice 19). This is right, with one window and one prerequisite.**

- **The window:** the centre has not been `active` since the snapshot. Then no customer or real payment exists that a restore would delete. `revert` refuses after that: it looks for a go-live or reactivation audit entry later than the snapshot. The audit log is append-only, so a restore cannot lose the answer.
- **The prerequisite: the snapshot must stream.** Today the whole centre is held in memory during an export and a restore (`docs/superpowers/plans/2026-10-30-platform-administration.md` T5; platform §14 defers chunking here). The first load's snapshot is of a nearly empty centre, but **the final load's holds about 3 million rows**, and so does every later XC-6 export. T2 changes both ways to streams: a server-side cursor per table on export, NDJSON read line by line on restore in the existing 1 000-row statements, document bytes one at a time. **Restore stays one transaction** (its atomicity is why it is the undo), with `DATA_JOB_STEP` and `DATA_JOB_STATEMENT_TIMEOUT` configurable.
- **Details the restore must get right:**
  - `consentsAfter` must exclude `source = imported`, or an adopted profile keeps the consents of an undone import.
  - Staging survives, so a corrected re-commit does not need `stage` again.
  - `ImportBatch` is inside the snapshot and returns to its old status; `revert` then sets `reverted` and writes an audit entry (append-only, so it survives).
  - Erasures re-apply (GDPR §2.8), which re-creates their tombstones (§10.3).
  - **The CLI builds on the snapshot services but must not run `DataJobRunner`'s boot sweep:** its "rows still `running` are `failed`" would kill a job of the running api, and an api restart would mark the CLI's snapshot `INTERRUPTED`. The CLI module omits the hook; the runbook freezes deploys during a commit. A snapshot marked so makes the commit stop safely.

### 8.4 Verification after import

`verify` reads live tables under RLS and writes `ImportBatch.reconciliation`, the last sheet of the report and a console table. Every line reads source total, skipped with reason, expected, found, difference; **every difference must be 0**.

| Check | Compared |
|---|---|
| Counts per entity | Staged − skipped − tombstoned against live rows through refs |
| Customers | + `controlTotals.customers` when given |
| Future bookings | Count and Σ amount, per resource and day |
| Past bookings | Count per status and year |
| Credit | Σ, **and per account**: each `customer_credit` balance equals its row |
| Debts | Σ `owedPastDue` + not-yet-due against the file |
| Vouchers, passes | Σ remaining value, Σ remaining uses per activity |
| Past payments | Count, Σ |
| Ledger | Every imported transaction sums to 0; the §7.2 equity identity |
| Bookings with no participant | **0** |
| Profiles with no `self` person | **0** |
| Outbox rows created by the batch | **0** |
| Keycloak users created | **0** (none is ever attempted) |

Then a **human spot check:** `verify` prints 20 random source ids, drawn across customers with credit, passes and future bookings. A centre person opens each customer in `prelive` beside the old system and confirms. The operator notes it in the support case.

### 8.5 `CentreStatus.prelive`

**Decided (Owner delegated, 2026-10-31):** `CentreStatus.prelive` is added.

**The problem.** `suspended` answers 503 to everyone including staff (ADR-0033), so the centre admin could not review the data, nor approve a grant. `active` runs every job: reminders go out the moment staff look, and the nightly job starts anonymising old profiles before the centre has even opened.

**The value.** A third status, in which only this centre's staff get in.
- **Jobs:** every sweep already filters `status: active`, so `prelive` is skipped with no change in any task.
- **API:** `CentreGuard` lets it through; `AccessGuard`, after authentication, answers 503 `CENTRE_SUSPENDED` unless the caller has a `StaffMember` here or a support grant. Public routes answer the same, except the `@AvailableWhenSuspended()` allowlist. The route-inventory spec pins it.
- **Web:** `CentreContextDto` gains `prelive`. The public site shows the suspended fallback with its own copy (G-M1); staff signing in reach the normal staff app under a banner (G-M2).
- **Platform:** a new centre stays `active` by default, and no platform route can set `prelive`. `import stage` moves an `active` centre with no bookings to `prelive`; only `golive` leaves it. The console's reactivate refuses a suspended centre with an unverified batch, 409 `IMPORT_IN_PROGRESS`, so nothing skips the gate. A chip in the centres list (G-M3).
- **The restore precondition is not widened:** `revert` suspends first.

**Why it is worth the addition:** without it, a centre's first look at its own migrated data is with customers already arriving and the jobs already running. **Fallback if the owner says no:** commit while suspended, go active straight after `verify`, spot check in the first minutes of opening, and accept that undo would delete anything booked by then.

Staff may touch things in `prelive`: their mail-producing actions queue rows the worker skips while not active, and a row left pending would go out at go-live if younger than 48 h. So the gate requires none, or `--drop-pending` marks them `skipped` / `stale`. A staff test booking must be cancelled before go-live.

### 8.6 The go-live gate

`golive` refuses unless: the last batch is `committed` and `verifiedAt` is set; no difference in `reconciliation`; no future booking on an archived resource or activity; a published price list exists for every live activity; no pending outbox row; no held booking. Then: status `active`, resolver invalidated, audit entry. The undo window closes here, and the command says so and asks for `--confirm`.

### 8.7 Cutover day

Times are examples for a centre closing at 22:00 and opening at 07:00. Numbers from the T11 gate replace them.

| When | Who | Step |
|---|---|---|
| T−21 d | Centre, operator | Processing contract signed. Centre supplies a first export by the channel agreed for that centre, encrypted. Operator writes the mapping profile. |
| T−20 d | Operator | `adapt`, `stage`, `check`. Report to the centre, including how many old inactive customers the first night's job will anonymise, so the centre knows beforehand (§10.4). |
| T−20…−8 d | Centre | Fixes data in the old system or the file. Repeat until the report is clean. Admin sets up courts, hours, prices, staff (invited fresh, AUTH-4). |
| T−7 d | Operator | **First load**: `commit`, `verify`. Centre is `prelive`. |
| T−7…−1 d | Centre | Reviews archived and draft items, trains reception on real data, spot check. |
| T−1 d | Centre | Tells customers the date and how to sign up with the same e-mail. **The centre's own message;** we send nothing. Old online booking closes at the chosen moment. |
| T 22:00 | Centre | Last desk booking. **Old system frozen,** control totals read off its screens into the manifest. |
| T 22:15 | Operator | Fresh full export, `adapt`, `stage`, `check`. |
| T 22:45 | Centre, operator | Report read together. Any blocker is fixed or the cutover is called off, which is cheap: the old system still runs. **Last point of no cost.** |
| T 23:00 | Operator | **Final load**: `commit` (snapshot first), `verify`. Owner of the database runs `ANALYZE` on the changed tables. |
| T 23:45 | Centre | Spot check of the 20. |
| T 06:30 | Operator, centre | `golive --confirm`. |
| T+0 07:00 | Reception | Open. |
| T+1 d | Operator | Watches: bounces on reminders, the first anonymisation run, the duplicate list. |
| T+30 d | System | Source files and staging purged (§12). Old system may be switched off once the centre has its own archive. |
| When switched off | Operator | Archives the `ImportSource`: tombstones go (§10.3). No further re-import from it. |

**If it fails at 02:00:** `revert`, the centre stays on the old system on Sunday. The old system was only frozen, never changed, so going back costs a day.

## 9. Nothing gets sent, nothing gets triggered

| Thing | Why it cannot fire |
|---|---|
| Booking confirmation, moved, cancelled, expired | Written only by services; the importer writes rows by SQL and has no import path to `src/notifications/` or `src/booking/` services. depcruise `import-no-mail-no-keycloak`. |
| Sign-up, invitation, password mail | Only Keycloak sends these. The importer never calls Keycloak and creates no user or `UserAccount`. |
| Reminders, status notices, hold sweep, completion sweep, anonymisation, send worker | All filter `status: active` (`src/booking/cron/*`, `src/customer/cron/student-status-expiry.task.ts`, `src/customer-data/cron/customer-anonymise.task.ts`, `src/notifications/cron/notifications-send.task.ts`). Commit needs a non-active centre. |
| Watcher mail | `notifyWatchers` is called from cancel and expire services only, not from direct writes. `BookingWatch` is not imported, and none is live in a centre that never opened. |
| Holds | The importer refuses to write `held`. |
| Past bookings after go-live | `imported_history` is outside reminders, availability, arrivals, closure impact, completion and XC-7 by the existing predicates. |

**After go-live, imported future bookings behave as normal,** on purpose (notifications design, "Import (XC-27)"): they get the reminder and are cancelled, moved and checked in like any others. `createdAt` is the source's, so the "just booked" skip does not swallow the reminder. **The first day's reminder volume is on the report.** Imported e-mails are unverified, so some bounce; the outcome is `rejected`, per row.

**The tests prove it:** after a full fixture commit and `golive`, `notification_outbox` has no row until the first job, and then only the expected reminders; the MSW Keycloak handlers assert zero calls; Mailpit sees nothing.

## 10. People, consent, GDPR

### 10.1 E-mail matching and duplicates

**How e-mails match:** `normalizeEmail`: trim and lower-case, the one function sign-up uses. No removing dots or plus-tags, because it would differ from what the claim compares (accounts design, "Claim": the claim matches the verified token's e-mail against `emailNormalized`). A string that fails `IsPlainEmail` becomes no e-mail, with a warning.

Within the file, grouped by normalised e-mail:

| Case | Result |
|---|---|
| Same e-mail, same folded name, phones equal or one absent | **One person,** a duplicate within the source. One profile, all source ids mapped to it (Choice 13), values from the latest `last_visit_at`, gaps filled. Credit and bookings add up. Warning. |
| Same e-mail, different names | Different people (a family sharing a mailbox). `customer_profile_email_live` allows one holder, so **the one with the latest `last_visit_at` keeps it; the others load with no e-mail**. Warning with the rows. They stay reachable by phone at the desk and can be given an e-mail there. |

Against live profiles at this centre: a matching e-mail on a live profile, **with or without an account, is adopted**: ref created, gaps filled, nothing overwritten, credit and history attach. That is how someone who already signed up does not end up a duplicate. **A phone never matches automatically** (ADR-0008): a new profile, then the existing CUS-4 suggestion appears, and reception merges or dismisses. The report counts the pairs in advance. Family phones will produce dismissals, not errors.

**Why not auto-merge same phone or same name:** it would pour one person's credit into another's account with no one looking.

### 10.2 Accounts and customer numbers

- **Password-less, no invitation.** `userAccountId` null, exactly like a desk profile, and nothing else is new. **The claim is the existing path untouched:** sign-up with that e-mail, Keycloak says verified, `GET /me` says `claimableProfile`, `POST /me/profile` links it (`src/customer/me.service.ts`; ADR-0008). A merged or anonymised profile is not claimable (`LIVE_PROFILE`). Sign-up consents are appended, and the latest wins.
- **What a claim gets:** bookings, credit, passes and debts of that profile. A typo'd e-mail in the source that happens to be someone's real mailbox gives them that profile, the same exposure as a desk profile with a wrong e-mail today. Stated, not solved; the report's "no e-mail" and "shared" lists lower it.
- **Customer numbers kept as they are,** so old printed cards still find the person (search by number is exact, `src/customer-desk/search/`). A non-numeric number cannot collide. **A numeric number ≥ 100001 could collide later** with `customer_number_seq`, one global series, and abort someone's walk-in. Closing stage calls a definer function, `app_import_advance_customer_number(p_max bigint)`, to move the sequence past the centre's highest numeric number of up to 9 digits. Longer numbers can never be reached. A blank number takes the sequence's next, as for a walk-in. Duplicate numbers in the file → blocker.
- **Staff are not imported** (AUTH-4).

### 10.3 Consent, and the erased staying erased

**What carries over:**

| Source fact | Written | Why |
|---|---|---|
| Marketing yes, with a date | `granted true`, `source imported`, `givenAt` original, `importBatchId` | Same controller, same purpose; the centre gave its customers that promise. |
| Marketing withdrawn, with a date | `granted false`, same | A withdrawal must survive the move. |
| Marketing yes, no date, or a pre-ticked default | **Nothing** (warning) | We cannot prove it. Absent means no consent. |
| Terms or privacy accepted, with a date | Written, `termsVersion` null | Evidence of what they did then. It is **not** acceptance of the new terms: `recordSignUp` still asks at the claim. |
| Anything else (no record) | Nothing | **Never fabricated.** Reception-only profiles have none either. |

**Decided (Owner delegated, 2026-10-31):** dated marketing consents carry over. Flagged for the lawyer's review before the first live migration (§16). **Fallback:** one flag, import none as granted.

**How the audit trail shows imported data:**
- `ActorKind import` on booking events, as drawn in the panel history ("Import", G-R25), and in the audit log (`AuditLogEntry` per batch and step, counts only). **No per-row audit entries:** 3 million rows of "imported" add nothing `ExternalRef` does not hold.
- `ConsentRecord.source imported` with its batch.
- `ExternalRef` traces any row to source, id and last batch.
- The customer card says "Importovaný profil · od {date}" (closes the customers open question): `CustomerCardDto` gains `importedAt: string | null`, the earliest ref's `createdAt`, gone after erasure (G-M5).
- `Attendance.method imported`; `checkin_attendance_actor` already allows it.

**Personal data map (GDPR §7.1):** a new `ImportPersonalData` step and map rows:

| Store | Copy | Erasure |
|---|---|---|
| `import_external_ref` | source id, source label | **Deleted**, replaced by tombstones |
| `imported_payment` | yes | Kept, anonymous through the profile: `reference` and `method_label` cleared |
| `import_staging.row` (only until purge) | no | **Deleted** by `target_id` and external id |
| Encrypted source file | no | Not reachable by row. It holds at most 30 days after commit, like a backup: stated. |

**Erased stays erased. §7.4 of GDPR needs a fix:** it says the erasure deletes the profile's refs *and* that a re-run skips a ref whose target is anonymised. If the ref is gone, nothing is left to skip: the re-run would create the person again. So:

- **`ImportTombstone`:** at erasure, while the centre has an unarchived `ImportSource`, write `HMAC-SHA256(IMPORT_TOMBSTONE_KEY, centreId | sourceId | externalId)` per ref, and one of the normalised e-mail. Refs still go, as GDPR says. The key lives in the secret store (XC-18; Joi required, new).
- **At `check`:** each customer row's two hashes are looked up. A hit means `tombstoned`: not written, counted without detail ("{n} lidí…"). Their other rows (bookings, credit) follow to skips. An erased person's credit does not load either: the only exception to "open money never drops". The report shows the sum as one figure, "credit of people erased here", and `verify` reconciles it as such.
- **Decided (Owner delegated, 2026-10-31):** keyed hashes of erased people are kept until the old system is off. Flagged for the lawyer's review before the first live migration (§16). **Fallback:** tombstones by source id only.
- **Why a keyed hash:** a plain hash of an e-mail can be reversed by trying addresses. With the key held apart, the row names nobody, and the GDPR canary scan passes. It is pseudonymous data kept for the very purpose of honouring the erasure.
- **When it ends:** archiving the `ImportSource` (when the old system is off) deletes the tombstones. After that no re-import exists to protect against.
- **Limit:** a person erased *before* any `ImportSource` exists at this centre leaves no tombstone. That needs a native erasure before a first import, in a centre that has not opened.
- **Also:** a source row with `anonymised_at` imports through the same fixed label, no contacts, and the CHECK (GDPR §7.4).
- **Restore:** tombstones are ordinary rows; a restore to an older state re-applies erasures through `ErasureReapplyService`, whose steps write them again.

### 10.4 Merge and retention

- `ImportProfileMerge` joins `PROFILE_MERGE_STEPS`: re-point refs and `ImportedPayment` to the survivor (customers §7.3 binding; ADR-0007).
- `lastActivityAt` = `last_visit_at` (GDPR §2.6), else null and the job uses history. `createdAt` is the source's when given.
- **Long-inactive people:** import them, and the first night's job anonymises them. *Why not filter at import:* the totals would stop reconciling and history would lose its bookers; the job's rules, with their blockers, are already right. The count is on the report; a centre that wants them kept lengthens `anonymiseAfterMonths` first. **Decided (Owner delegated, 2026-10-31):** the centre is told beforehand (§8.7).
- `date_of_birth` loads only when the file has it, and the centre should leave it out unless it is used (XC-14). The mapping profile is an allowlist, so everything else never arrives.

## 11. Performance

**Reference centre:** 20 000 customers, 500 000 bookings, of which about 5 000 are future.

**Measured by G1 (2026-11-03)** on the dev compose PostgreSQL (Docker on a Windows dev machine), a throwaway database, generated data from `api/scripts/generate-import-fixture.mjs --bookings 500000 --passes 6000 --pdfs 500` (20 000 customers, 5 000 future bookings, 420 762 visits, 94 732 past payments, 50 000 documents of which 500 carry a 50 KB PDF, 6 000 passes), the CLI from `dist` with `DATA_JOB_*` timeouts at 2 h, at `5d5c433a`:

| | Rows, measured |
|---|---|
| Staging, one batch | 1 150 544 |
| Profile, person, consent, notes | 82 000, refs 20 000 |
| Booking, order, line, participant, event, benefit use | 2 480 251, refs 524 750 |
| Attendance | 420 762 |
| Ledger: transactions, entries | 20 467, 40 934 |
| All refs of the centre | 1 127 286 |
| Database growth, with indexes | 19 MB to 4.0 GB after the first load; 5.1 GB after the final load with a second batch staged. Staging is 3.2 GB of it with two batches, and goes with the purge 30 days after `committedAt`. |

| Step | Budget | Measured | Peak RSS |
|---|---|---|---|
| `stage`, full | | 67 s | 823 MB |
| `check`, first load | | 468 s (before `15f6bf97`: 820 s); again after a revert, two batches staged, 688 s | 753 MB |
| `stage` + `check`, final load | 30 min | 67 s + 644 s = 11.8 min | 806 MB |
| `commit` first load, incl. snapshot | 60 min | **9.7 min** (580 s). On `11f691fb`: 35.8 min; before G1's fixes: 51.8 min | 620 MB |
| `commit` final load, 2 % changed, incl. snapshot of the full state | 45 min | **3.1 min** (186 s, about 60 s of it the snapshot) | 838 MB |
| `verify` | 10 min | **95 s**, 0 differences (before `5d5c433a`: the spot check alone ran past 15 min and was stopped) | 384 MB |
| `revert` from the full state | 30 min | **10.8 min** (651 s, with the 65 s wait and the pre-restore export); the first load's revert after it 4.6 min | 815 MB |
| CLI resident memory | under 1 GB | 838 MB at most | |
| NFR-1 search, after `ANALYZE` | 300 ms p95 | 200 ms p95 (60 requests) | |
| NFR-2 day and stamp, imported centre, after `ANALYZE` | 1 s | day 37 ms p95, stamp 13 ms p95 | |
| Another centre's calendar during `commit` | NFR-2 | day 30 ms p95, stamp 12 ms p95 (702 polls through the first load) | |
| Audit log, 500 000 imported `booking_event` rows | usable | 15 to 19 ms a page, any filter | |

Per file, first load with the fixes: bookings 315 s, visits 71 s, passes 54 s, past payments 21 s, billing documents with the PDFs 17 s, every other file under 35 s. `ANALYZE` of the whole database after the load: 2 s. The audit log lists staff events only (`actor_kind = 'staff'`), so imported events cost it nothing and never show; its deep pages at scale are the pg suite's `audit-log-performance`.

**What G1 found, all fixed:** under RLS a condition holding a subquery is never leakproof, so `x.id = <resolvedTarget>` never reached an index and read the centre's whole table once per row (2.1 ms a row against 20 000 persons, 36 ms against 500 000 bookings). Every such site now joins `resolvedJoin`/`resolvedFrom`, which answer one row (`f753e3ea`, `655ed7dc`). `check` analyzes staging, or a new batch plans nested loops over the whole table (`282b5063`, through an owner function since `4b476789`). A CTE used once is folded back into its EXISTS: `MATERIALIZED` (`15f6bf97`). Refs need `(source_id, external_id)`, as the enum in the unique key is only a filter (`dc9ffda8`). The spot check reads its holders once (`5d5c433a`).

**Why it holds:**
- Set-based `INSERT … SELECT` keeps rows out of Node. Node streams files, holding one 2 000-row chunk, and never loads a file.
- Past bookings sit outside the gist exclusion (the partial index skips them) and outside the hold and completion indexes' interesting ranges. The cost is composite FK checks and btree and trigram maintenance. At an assumed 5–15 k rows/s, 3 M rows takes 4–10 min of pure write; budget allows for much worse.
- The `customer_person_search_keys` trigger runs per row: 20 000 is nothing.
- `LedgerService` posts per account, one by one: 25 000 at a few ms each.

**Acceptance gate (T11, on the dev compose PostgreSQL, generated data from the seeded script, §17):**

| Step | Budget |
|---|---|
| `stage` + `check`, full | 30 min |
| `commit` first load, incl. snapshot | 60 min |
| `commit` final load with 2 % changed, incl. streaming snapshot of 3 M rows | 45 min |
| `verify` | 10 min |
| `revert` from the full state | 30 min |
| CLI resident memory | under 1 GB |
| NFR-1, NFR-2 on that data after `ANALYZE` | still met |
| Another centre's calendar during `commit` | NFR-2 still met (XC-5) |

A miss is investigated before the first live centre, with the cutover plan changed if needed. **Shared database, so indexes are never dropped for an import.** Commit runs at night, and chunks are short so no lock is held long. The audit log screen must stay usable with 500 000 `booking_event` rows dated in the past; T11 measures it.

## 12. Retention of what was handed over

| What | Where | How long |
|---|---|---|
| Plain source files | The operator's working copy | Deleted the same session; checklist. Never in the repo or the document store. |
| Encrypted copy (sha256 recorded) | `ImportFileStore` (new, `IMPORT_STORE_DIR`), same AES-256-GCM as snapshots, same driver as `SnapshotStore`, a separate directory | **30 days after the batch's last commit**; a never-committed batch 30 days after last use |
| `import_staging.row` | Database | Same. Deleted with it. |
| `pre_import` snapshot | Snapshot store | `SNAPSHOT_RETENTION_DAYS` (30) |
| Report (no personal values) | `Document`, `retainUntil` | 120 days after its `check` (a `Document` is immutable, so the date is fixed at creation), then the existing sweep; the purge clears `reportDocumentId` first |
| `ImportBatch` with counts and reconciliation totals | Table | Kept: this is the record of why opening balances are what they are |
| `ExternalRef` | Table | Kept until erasure; traceability is XC-27's point |
| Tombstones | Table | Until the source is archived |

**Job:** `src/cron/import-purge.ts` + `src/import/cron/import-purge.task.ts` + a daily deployment entry (the three-part pattern). It is idempotent, and logs counts only. A run failing for one batch continues and exits non-zero.

**Refines ADR-0007's** "source statement kept in the batch report": the per-account statement is always derivable from `opening_balance` entries plus refs, and totals live on the batch, so no personal figure list needs keeping. The ERD note's "deleted after commit plus a short window" stands.

## 13. Camps readiness (XC-25)

Nothing here blocks it.

- **People:** v1 writes one `self` person per profile, and always a `BookingParticipant`. `persons.csv` and `booking_participants.csv` are reserved names in the format, `pending` until P4, so children and several attendees add rows, not a redesign.
- **Instalments:** a future booking gets one charge part; `debts.csv` adds a part per row. `due_parts.csv` is reserved.
- **Attendance:** per person and day, nullable booking: `visits.csv` already fits a session.
- **Tiers:** the importer's no-tier archived policy and the current policy touch nothing in the tier model.
- **Documents:** sensitivity classes hold. **Health and child documents from a source are refused in v1:** no format file accepts them (XC-14). A `document` import later takes `special_category` with `encryptionKeyRef`.
- **Source camp registrations:** left out of the mapping profile, and listed by the operator in the handover as "stays in your old system's export".
- `ImportEntityType` grows by value only.

## 14. Coverage: every model has a decision

`IMPORT_COVERAGE` (`src/import/coverage.ts`, pure) holds this table. A spec fails when a forced-RLS table is not listed, like `PERSONAL_DATA_MAP`, so **a new table cannot escape XC-27**.

**Importable**

| Model | File | Note |
|---|---|---|
| `CustomerProfile`, `Person` | `customers` | One `self` per profile |
| `ConsentRecord` | `consents` | §10.3 |
| `CustomerNote` | `customer_notes` | §3.4 |
| `CustomerGroup`, `CustomerGroupMembership` | `customer_groups`, `group_memberships` | |
| `Activity`, `Resource`, `ResourceActivity`, `AddOn` | `activities`, `resources`, `add_ons` | Archived until reviewed |
| `OpeningSchedule`, `OpeningHours`, `OpeningException`, `ResourceClosure` | `opening_hours`, `opening_exceptions`, `closures` | Mostly set by hand; closures in the future matter most |
| `PriceList`, `PriceRow`, `PriceCell`, `Surcharge` | `price_lists` | Drafts; history never depends on them |
| `CentreSettings` | `centre_settings` | Subset |
| `Booking` | `bookings` | |
| `Order`, `OrderLine`, `OrderDuePart` | `bookings`, `debts` | |
| `BookingParticipant`, `BookingEvent` | written with `bookings` | Always one of each |
| `Attendance` | `visits` | |
| `BenefitProvider`, `BenefitCoverage`, `BenefitCardUse` | `benefit_providers`, `bookings` | Past uses confirmed; future ones declared |
| `CentreCompany`, `NumberSeries`, `BillingDocument` | `company`, `number_series`, `billing_documents` | Payments |
| `LedgerAccount`, `LedgerTransaction`, `LedgerEntry` | `credit_balances`, `debts`, `gift_vouchers`, `bookings` | Opening positions only, by posting |
| `Product`, `ProductPassItem`, `Pass`, `PassAllowance`, `PassUse`, `Membership`, `GiftVoucher`, `DiscountRule`, `DiscountCode` | as §3.3 | Passes card |
| `ImportedPayment` (new) | `past_payments` | |
| `Document` | with `billing_pdfs` | `invoice_pdf`, `receipt_pdf` only |

**Derived or written by the tool**

| Model | How |
|---|---|
| `ImportSource`, `ImportBatch`, `ExternalRef`, `ImportTombstone` | The tool's own |
| `AuditLogEntry` | Per batch and step, counts only |
| `CentreSnapshot`, `CentreRestore` | By the snapshot services |

**Deliberately excluded**

| Model | Reason |
|---|---|
| `Centre` | Created by PLT-1 before the first run; the batch is scoped to it |
| `CentreSite`, `CentrePhoto` | The look and public details are the centre's own, entered with live preview; re-encoded images and map renders do not belong in a bulk path (closes "Map renders per centre" for import) |
| `UserAccount` | Passwords cannot move; created by sign-up (XC-27, ADR-0008) |
| `StaffMember` | Invited fresh with two factors (AUTH-4, XC-15) |
| `CustomerDuplicateDismissal` | A staff decision about our rows |
| `PersonalDataAccess` | Our access log; a source's views are not our log (centre-administration §7) |
| `SupportGrant` | Ours, approved by the centre |
| `CancellationPolicy`, `CancellationTier` | Set by the admin; the importer writes one archived no-tier version for history (§8.1) |
| `BookingWatch` | Transient, dead once the day passes |
| `CheckInKiosk` | Paired per device, holds a token hash |
| `NotificationOutbox` | Never (§9) |
| `Payment`, `PaymentPart`, `Refund` | Live money only (§7.1); the past goes to `ImportedPayment` |
| `PaymentGatewayAccount` | Credentials are never imported (payments §7.8); the centre connects its own |
| `PaymentGatewayEvent` | The gateway's own record of live payments |
| `DiscountCodeRedemption` | History of a code; `maxUses` loads reduced by what was used |
| `CodeAttempt` | Pruned brute-force counter |

## 15. Schema delta, ERD delta, changes elsewhere

### 15.1 Prisma

Lands the pending diagram 6 plus the below. All new models carry the audit block and forced RLS through `app_enable_tenant_rls`.

```
enum CentreStatus { active suspended prelive }
enum CheckInMethod { desk_scan desk_manual self_service imported }
enum ImportEntityType { … the ERD's values, plus company number_series discount_code visit credit_balance debt past_payment }

model ImportBatch { …ERD…, supportGrantId uuid, reportSha256?, preImportSnapshotId? (no FK, ERD Choice 29), progress Json?,
                    reconciliation Json?, failureCode?, checkedAt?, committedAt?, verifiedAt?, purgedAt? }   // `dryRun` removed
model ImportedPayment { id uuid, centreId, customerProfileId, orderId?, importBatchId, paidAt, amountMinor Int, currency,
                        methodLabel?, reference? }
model ImportTombstone { id bigint, centreId, sourceId, hash, kind (external_id|email), @@unique([centreId, hash]) }
```

- `ConsentRecord.importBatchId` (approved).
- With payments: `LedgerTransactionKind.imported_settlement` (§7.7).

**Hand SQL:** schema and table `import_staging.row` with its RLS policy; `GRANT`s for `bts_import`; `bts_app` gets SELECT on `import_external_ref`, `imported_payment` for the card and the panel, DELETE on `import_external_ref` and INSERT on `import_tombstone` for the erasure, UPDATE on `import_external_ref(entity_id)` and `imported_payment(customer_profile_id)` for the merge, and on `imported_payment(method_label, reference)` for the erasure. `imported_payment` allows no other change. `app_import_advance_customer_number`. An index on `import_external_ref (centre_id, entity_type, entity_id)`.

**Provisioned outside migrations:** `bts_import`, as `bts_customer_search` was.

**Config:** `IMPORT_STORE_DIR`, `IMPORT_TOMBSTONE_KEY`, in Joi, `AppConfigService`, `.example.env`, `test/config/.env.test`, CI secret templates.

### 15.2 ERD delta (landed by `api-dev` with the schema; `Last updated` only, line 3 untouched)

```mermaid
erDiagram
  ImportSource ||--o{ ImportBatch : "is run as"
  ImportSource ||--o{ ExternalRef : "identifies"
  ImportSource ||--o{ ImportTombstone : "remembers erasures of"
  ImportBatch ||--o{ ExternalRef : "created or updated"
  ImportBatch ||--o{ ImportedPayment : "loaded"
  ImportBatch |o--o{ ConsentRecord : "imported"
  ImportBatch |o--o| Document : "reports in"
  SupportGrant ||--o{ ImportBatch : "authorises"
  CustomerProfile ||--o{ ImportedPayment : "paid, before the move"
  Order |o--o{ ImportedPayment : "was paid by"

  ImportBatch {
    uuid id PK
    uuid centreId FK
    uuid sourceId FK
    uuid startedByAccountId FK
    uuid supportGrantId FK
    uuid reportDocumentId FK "nullable"
    uuid preImportSnapshotId "no FK, ERD Choice 29"
    ImportBatchStatus status
    timestamptz cutoverAt "history boundary"
    jsonb counts "per entity type"
    jsonb reconciliation "source, expected, found"
    timestamptz verifiedAt
  }
  ImportedPayment {
    uuid id PK
    uuid centreId FK
    uuid customerProfileId FK
    uuid orderId FK "nullable"
    uuid importBatchId FK
    int amountMinor "signed, source amount"
    Currency currency
    timestamptz paidAt
  }
  ImportTombstone {
    bigint id PK
    uuid centreId FK
    uuid sourceId FK
    string hash UK "keyed hash, with centreId"
    ImportTombstoneKind kind
  }
```

**`Entities`:**
- `ImportedPayment` | `imported_payment` | A read-only record of a payment made in the old system: never a `Payment`, no ledger link, not refundable. Anonymous through its profile after erasure. | XC-27, GDPR-1
- `ImportTombstone` | `import_tombstone` | A keyed hash of an erased person's source id or e-mail, so a re-import does not bring them back. Removed when the source is archived. | XC-27, GDPR-1, GDPR-4
- `ImportBatch`: Purpose gains "authorised by a support grant; carries the reconciliation totals; progress per step". Remove `dryRun`.

**`Enums`:** `CentreStatus` + `prelive`. `CheckInMethod` + `imported`. `ImportTombstoneKind`: `external_id`, `email`. `ImportEntityType` + the values above. `LedgerTransactionKind` + `imported_settlement` (with payments).

**Choices (numbered at landing):**
- **`prelive` status.** Alternative: go active unannounced. Why: every job already filters on `active`, and staff must see their data before customers or mail.
- **Open positions in the ledger, the past in `ImportedPayment`.** Alternative: post the past. Why: no millions of entries, and nothing past can reach a refund walk or the daily summary.
- **Tombstones beside `ExternalRef`.** Alternative: keep refs on anonymised targets. Why: a source id identifies a person, and GDPR §7.4 requires its removal.
- **No strikes on imported events.** Amends Choice 15. Why: rules a customer never agreed to here should not count against them (XC-26's spirit), and the old system's counts are unknowable.

**Notes for implementation:** replace "A small centre commits in one transaction. A large one commits in resumable chunks" by "Commit always runs in resumable chunks." Replace "writes as the `import` actor with `SET LOCAL app.centre_id`" by adding "under the `bts_import` role, no BYPASSRLS". The RLS note's "import staging" under the BYPASSRLS line: staging is loaded by `bts_platform` and read by `bts_import`.

### 15.3 Amendments to earlier designs

| Design | Change | Why |
|---|---|---|
| GDPR §7.4 | "A re-run must never resurrect" is implemented by tombstones, not by a ref to an anonymised target | The two clauses contradicted each other |
| Payments §7.8 | "Payment history is not imported" means `Payment` rows; `ImportedPayment` exists | Owner: past payments must import |
| Payments §2.1, §2.2, §2.7 | `migration_equity` in the account list; `imported_settlement` a settled kind; such money refunds to credit only | §7.2, §7.4 |
| ADR-0007 | The statement is derivable, not stored per account | §12 |
| Choice 15 | History does not count strikes | §15.2 |

### 15.4 Code changes outside `src/import/`

- `src/sales/orders/order-lines.ts`: `imported` in `PRICE_LINE_KINDS` (§7.3).
- `src/platform/snapshots/*`: streams; `RestoreService.consentsAfter` excludes `imported` (§8.3).
- `src/auth/authorization/access.guard.ts`, `src/tenancy/centre.guard.ts`, `CentreContextDto`: `prelive` (§8.5). `CentreStatusEnum`, mapper, `platform-centres.service.ts`.
- `src/customer-desk/card/*`: `importedAt`. Booking panel: `paidInSourceMinor`.
- `src/customer-desk/merge/profile-merge.module.ts`: the step. `src/customer-data/` step array and map: the step.
- `src/audit/audit.service.ts`: `AuditedEntity` gains `ImportBatch`; the category map follows.
- `docker/postgres/init/01-roles.sql`, `.wiki/dev-environment.md`: the role.

### 15.5 Dependency-cruiser rules (`api/.dependency-cruiser.cjs`, T1)

| Rule | From | To (forbidden) |
|---|---|---|
| `import-no-mail-no-keycloak` | `^src/import/` | `^src/notifications/`, `^src/apis/keycloak-admin/`, `^src/payments/`, `^src/booking/(bookings\|cancellation\|desk\|watches)/` |
| `import-format-pure` | `^src/import/format/` | `@nestjs`, `generated/prisma`, anything outside `src/import/format/` |
| `import-module-leaf` | `^src/(?!import/\|cron/\|customer-desk/merge/profile-merge\.module\.ts$\|customer-data/)` | `^src/import/` |
| `import-not-in-api` | `^src/app\.module\.ts$` | `^src/import/cli/` |
| `import-db-private` | `^src/(?!import/)` | `^src/import/db/` |

The step classes for merge and erasure import pure helpers only, per the existing pattern. `snapshot-store-private` gains `src/import/files/` with a one-line reason (same driver, separate directory).

## 16. The owner's decisions

All three decided (Owner delegated, 2026-10-31).

1. **`prelive` (§8.5).** Staff can sign in and check everything before customers or jobs start, at the cost of one more status across guard, web and console. **Decided: added.** Without it, the first look at migrated data happens with customers arriving and reminders going out, and undo would delete their bookings.
2. **Legal, with the lawyer already on the GDPR list (GDPR §16), before the first live centre:** (a) keeping keyed hashes of erased people until the old system is off (§10.3); (b) carrying marketing consents over with their original date (§10.3). **Decided: proceed on both,** flagged for that review, with one-line fallbacks: tombstones by source id only; import no marketing consent as granted.
3. **Old inactive people (§10.4).** A centre with years of old data will see many anonymised on the first night. **Decided: import them, anonymised by the first night's job,** with the count on the report and the centre told beforehand. The alternative, leaving them behind, breaks the totals.

Spec §11 item 10 (processing contract template) now blocks the first migration too, not just the first paying centre.

### 16.1 Architect's calls (recorded, overrulable)

1. A CLI, not a console (§2.1).
2. The report holds no personal values, even at some cost in convenience (§6).
3. Imported future bookings take the centre's **current** cancellation policy. A centre normally sets the same rules it had; a customer treated worse is one admin's waive away. The alternative, a no-fee policy, would let every such booking cancel free up to the last minute.
4. No strikes from history (§8.1).
5. Prepaid imported bookings refund to credit only (§7.4).
6. A family sharing an e-mail: the most recent visitor keeps it, and the others load without (§10.1). Family members (P4) solve it properly.
7. No per-row audit entries (§10.3).
8. Staging is one generic table, not one per entity (§5.2).
9. CSV only, not JSON too (§3.1).

## 17. Tests

### 17.1 The fixture

**`api/test/fixtures/import/fake-centre/`, committed:**
- `source/`: a fake old system's export **in its messy form**: XLSX and a Windows-1250 `;` CSV with decimal commas and Czech headers of our own invention, not any product's layout.
- `profile.json`: its mapping profile. `canonical/`: the expected output of `adapt`. `expected/`: the expected counts, reconciliation and problem list.
- **The centre is invented** ("Sportovní areál Testov"): names from a generated list, e-mails `@example.com`, phones generated and used only here.
- About 300 customers and 3 000 bookings, sized to run in the normal e2e suite, with **one deliberate defect per problem code** (§6), named in a `defects.md` beside it. It also holds: a family mailbox; a same-person duplicate; a shared phone; a person erased between two runs; a DST booking on each kind of day; a future overlap; a retired court; an archived group; a customer with credit, a pass, a debt and a future paid booking all at once; an imported number above 100001; a formula-like source id (`=1+1`); an injection-like name (`<b>x</b>`, XC-19).

**`api/scripts/generate-import-fixture.mjs`:** a seeded generator making the 20 000 / 500 000 set in canonical form for T11. Only the script is committed.

### 17.2 Spec files (`api/test/import/`, on PGlite + MSW)

- `format.e2e-spec`: every type rule; unknown column refused; templates match the declaration.
- `adapt.e2e-spec`: fixture source → canonical exactly; unmapped value refused.
- `check.e2e-spec`: every code, severity, row and copy; **no live table changes** (row counts of every forced-RLS table before and after); report sha stable.
- `report.e2e-spec`: sheets, cs and en; **no fixture name, e-mail or phone anywhere in the XLSX or the logs** (canary); no formula cell.
- `commit-people.e2e-spec`: profiles, one `self` person each, e-mail rules (§10.1), adoption including an account profile, numbers and the sequence.
- `commit-bookings.e2e-spec`: every mapping row of §8.1; a participant for every booking; **a future imported booking checks in and writes attendance**; a future one blocks a native booking (23P01 → 409); history does not; moves and cancels of `imported` work with `imported` lines (total, reversal, due part); history update and delete refused for `bts_import`; no `limitStrike`.
- `claim.e2e-spec`: imported profile, verified sign-up with that e-mail: `claimed: true`, no second profile, bookings there; unverified: 403; phone match: hint only; merged or anonymised: not claimable.
- `consent.e2e-spec`: §10.3 table, row by row; a sign-up after import wins; `consentsAfter` skips imported ones on restore.
- `no-side-effects.e2e-spec`: §9: outbox empty after commit; zero Keycloak calls through MSW; every sweep skips `prelive`; reminders after `golive` are the expected set; the report's "after go-live" counts equal what then happens.
- `rerun.e2e-spec`: an identical re-run writes nothing (row counts and `updated_at`); each §5.3 row; a claimed profile is untouched; deletion inference only under `fullExport`.
- `resume.e2e-spec`: a failure injected per step; re-commit resumes; final state equals an uninterrupted run, row for row.
- `revert.e2e-spec`: state equals the snapshot; refused after `active`; `reverted` recorded; staging kept.
- `erasure.e2e-spec`: erase, re-import: not back by id, not back by e-mail with a new id; refs gone, tombstones hold no plain value (GDPR canary); merged duplicates; restore then re-import; archive removes tombstones.
- `merge.e2e-spec`: refs and payments re-pointed; re-run upserts into the survivor.
- `money.e2e-spec` (when payments lands): each §7.2 row and the identity; zero credit posts nothing; negative refused; past order owes nothing; imported debt counts in `owedPastDue`, can be paid and written off; a delta; refused once spent; refund of an imported settlement goes to credit.
- `verify.e2e-spec`: a clean run is all zero; a row tampered after commit is caught, per check.
- `purge.e2e-spec`: staging, file, report by date; other batches untouched.
- `coverage.e2e-spec`: an unclassified forced-RLS table fails. `tenancy-invariants`: new tables; staging not in the snapshot set; `bts_import` lacks BYPASSRLS, and a row for another centre is refused.
- `prelive.e2e-spec`: below.

### 17.3 Security test plan

- **`prelive`:** public route 503; customer token 503 on every route but the allowlist; this centre's staff pass; another centre's staff 503; platform admin with no grant 503. Route inventory pinned.
- **`CustomerCardDto.importedAt`, `paidInSourceMinor`:** existing role tests extended; another centre's row 404.
- **No import route exists:** the route-inventory spec asserts none under `import`.
- **Grant:** each command refused without one, with an expired, revoked or declined one, and with another centre's.
- **RLS:** §4's wrong row; a file referring to another centre's uuid finds nothing.
- **Secrets:** voucher codes absent from staging after `check`, from logs and from the report; the tombstone key absent from logs; a password column in a source is refused by `format`, and an unmapped one never leaves `adapt`.
- **Files:** a corrupt or oversized XLSX fails cleanly (`exceljs` streaming, a size limit); path traversal in `billing_pdfs` names refused.
- **Injection:** all SQL parameterised or built from catalog identifiers; names stored as plain text; `<b>x</b>` renders as text in the card.

### 17.4 Real-runtime acceptance (per task, QA doctrine pt 5)

Against the dev compose PostgreSQL, Keycloak and Mailpit, on a throwaway centre created by PLT-1, never touching `test-*` users:

- **CLI:** the real commands in order, with their outputs cited: `adapt`, `stage` (with a grant approved by the centre admin in the browser), `check`, `commit`, `verify`, `golive`; then `revert` on a second run.
- **API:** `curl` as a `test-*` staff user: the card of an imported customer, a future imported booking's panel.
- **Web (Playwright with Chrome, real login):** reception finds an imported customer by old number and name; sees history as read-only; checks in a future imported booking; attendance shows. A new Keycloak user with a fixture e-mail signs up through Mailpit verification, gets "we found your profile", and sees bookings and credit, **with no duplicate at the desk**.
- **Mailpit:** only the sign-up verification; no message from `commit`.
- **Regression:** `e2e/web/specs/data-migration.spec.ts` by `quality-engineer`, plus the runbook rehearsed once end to end, cutover style, on the T11 data set.

## 18. Web (strict)

Almost nothing, on purpose. **No screen for running an import.**

- **G-M1 `screen-centre-prelive`:** public view of a centre before opening. The composition of `screen-centre-suspended`, its own copy ("Tady se brzy otevírá rezervace." / en). Only what the system does: no date promised.
- **G-M2 staff banner:** a one-line strip atop the staff layout in `prelive` ("Centrum ještě není spuštěné. Zákazníci sem nemají přístup a neodcházejí žádné e-maily."). Tokens, `t()`, cs and en.
- **G-M3 `screen-platform-centres`:** a "Před spuštěním" status chip in the list, and its row menu (Suspend only; go-live is the CLI).
- **G-M4 booking panel, imported history:** the drawn state with the added line "Zaplaceno ve starém systému 1 480 Kč". Also the customer's own past-booking row, unchanged in layout.
- **G-M5 `screen-reception-customer-card`:** "Importovaný profil · od {date}", one caption line (no card, per the owner's rule).
- **G-M6 the cancel dialog of an imported prepaid booking:** the refund line reads to credit, with a one-line reason (§7.4). Drawn with the payments gaps.

The orchestrator draws them in `docs/html/files/mockups.html` before T9. Effective mode: strict.

`docs/testing-guide.md` gains: how to read the `prelive` state on the live copy, once there is a live-copy centre in it.

## 19. Tasks

**T1 (api-dev): schema, ERD, roles, rules.** §15.1, §15.2, §15.5; config; `IMPORT_COVERAGE` and its spec. *Evidence:* `\d` of the new tables; `bts_import` denied on a wrong centre; `npm run depcruise`.

**T2 (api-dev): streaming snapshot.** §8.3. *Tests:* existing snapshot suites stay green; memory-bounded export on `test:e2e:pg` with generated rows. *Evidence:* export and restore of a 3 M-row centre on dev PostgreSQL.

**T3 (api-dev): format and adapt.** `src/import/format/`, `adapt`, templates, `docs/import/`, the fixture source. *Evidence:* `adapt` on the fixture.

**T4 (api-dev): stage, check, report.** `import_staging`, `ImportFileStore`, the passes, every problem code, cs and en copy, the XLSX. *Evidence:* `stage` + `check` with a real grant; the report read critically; row counts unchanged.

**T5 (api-dev): commit A–C without products, re-runs.** `ImportDb`, `IMPORT_STEPS`, snapshot first, chunks, resume, adoption, profiles, consents, notes, memberships; §10.1, §10.2. *Evidence:* commit, re-run writes nothing.

**T6 (api-dev): commit D.** Bookings and everything written with them; `visits`; `order-lines.ts`; panel and card fields; `ImportedPayment`. *Evidence:* curl as `test-*` staff; a future imported booking checked in with attendance.

**T7 (api-dev): erasure, merge, purge.** §10.3, §10.4, §12; the cron. *Evidence:* erase and re-import on the real stack.

**T8 (api-dev): verify, revert, `prelive`, go-live.** §8.4–§8.6. *Evidence:* the full command sequence; the route answers per role.

**T9 (web-dev, after G-M1–G-M5): `prelive` and the small reads.** §18. *Evidence:* Playwright through real login; `--mui-*`; 375 px and desktop; light and dark.

**T10 (quality-engineer): phase end.** §17.4, the claim flow and the regression spec.

**T11 (api-dev or quality-engineer): performance gate.** The generator and §11's table on real PostgreSQL. Report the measured numbers; §11 and the cutover plan get updated.

**Then, inside their own cards (binding, §7.7):**
- **Payments:** `imported_settlement`, `migration_equity`, §7.4, the steps `company`, `number_series`, `billing_documents`, `debts`, `credit_balances`, future-booking postings, `money.e2e-spec`.
- **Credit:** spending, expiry from `as_of`, the erasure blocker for imported credit; nothing new in the format.
- **Passes-memberships-vouchers:** `products`, `discount_codes`, `passes`, `memberships`, `gift_vouchers`; merge, erasure and coverage rows; pass value postings.

**T12 (operator, before the first live centre, after those cards):** the full rehearsal on the test environment (XC-22) with the fixture at full size, including `revert`. **Tooling is "ready" only when this passes** (XC-27).

## 20. Review focus and the cases most likely to bite

1. **A history row reading as a debt.** Past order without account = owed 0. One due part written by mistake would block a customer online on opening day.
2. **`imported` not in total lines** (§7.3): today's code reads such a booking as free.
3. **Missing participant:** a booking without one checks in with no attendance. Verified to be 0.
4. **Family mailboxes:** `customer_profile_email_live` refuses a second holder; the rule must run at `check`, not fail at commit.
5. **Erasure resurrect** (§10.3): the original design's two clauses could not both work.
6. **`suspended` shuts out the admin** who has to approve the next grant. In `suspended` a grant cannot be approved; hence `prelive`, and a fresh grant is obtained before any step that would suspend.
7. **Snapshot memory** on the final load (§8.3).
8. **Boot sweep** marking a CLI snapshot `INTERRUPTED` (§8.3).
9. **A restore carrying imported consents over** (§8.3).
10. **Customer number collision** weeks after cutover, on someone's walk-in (§10.2).
11. **First night:** anonymisation, student notices and reminders firing together. All counted beforehand on the report, none surprising.
12. **Timezone:** local source times on DST days; a whole export an hour off would pass every other check, which is one reason the spot check exists.
13. **VAT on imported lines:** `vat_rate_bp` is required, so the default is used for lines without one. They are not tax evidence; source documents are.
14. **A voucher code in the clear** in staging between `stage` and `check`. `check` replaces it; the purge covers an abandoned batch; the source file is encrypted anyway.
15. **Reminder bounces** on stale imported e-mails: per-row `rejected`, watched on day 1.

## 21. ADR drafts (draft, number at wiki-sync)

- **ADR-A — The import is a platform-operator CLI over staging.** One canonical CSV format with a declarative mapping profile per source file; a generic `import_staging.row` outside the ERD and snapshots; `stage`, `check`, `commit`, `verify`, `revert`, `golive`; steps in a fixed array; `IMPORT_COVERAGE` classifies every tenant table. Commit runs in resumable chunks of set-based SQL. No route accepts an import. Implements XC-27; extends ADR-0007. *Why:* the smallest thing that handles 500 000 rows, with no upload surface.
- **ADR-B — `bts_import`: no BYPASSRLS.** A NOLOGIN role, a member of `bts_app`, plus staging rights, provisioned outside migrations; forced RLS applies to every commit, so one batch can only ever write one centre. It never sets `app.platform_restore`. Extends ADR-0010, ADR-0031, ADR-0059. *Why:* tenancy is enforced by the database, not by a `WHERE` in thousands of rows of hand SQL.
- **ADR-C — A migration needs a live support grant.** Each command except `adapt` and `golive` requires the centre admin's existing grant, recorded on the batch and in the centre's audit log. The report and logs hold no personal values. Implements XC-20 for imports. *Why:* the operator handles the raw file; the centre should decide and see it.
- **ADR-D — Open positions in the ledger, the past beside it.** Credit, debts, voucher value and money paid on future bookings post at cutover against `migration_equity`; nothing earlier posts. Past payments are `ImportedPayment`, never `Payment`. Money paid in the old system refunds to credit only. A re-run posts a delta only while an account holds nothing but opening entries. Imported history carries no strikes. Refines ADR-0005, ADR-0007; amends payments §7.8 and ERD Choice 15. *Why:* balances reconcile to the crown, and history cannot reach live money flows.
- **ADR-E — `CentreStatus.prelive`.** Staff of the centre only; every job skips it because they all filter on `active`. Extends ADR-0033. *Why:* staff must see migrated data before customers or mail do.
- **ADR-F — Undo ends at go-live.** A `pre_import` snapshot precedes every commit; `revert` restores it only while the centre has not been active since; afterwards fixes go forward. Snapshots stream; restore stays one transaction. Extends ADR-0034. *Why:* a restore after opening would delete real bookings and money.
- **ADR-G — Erased people stay erased through re-imports.** Erasure deletes `ExternalRef` and writes keyed hashes of source id and e-mail in `ImportTombstone`, removed when the source is archived. `check` drops matches. Amends GDPR §7.4 (customer-data-gdpr design). *Why:* deleting the ref alone would let the re-run bring the person back.
- **ADR-H — Consent carries over only with evidence.** Dated marketing yes and no, and dated terms as evidence; never accepted as our terms; absent or undated means none. Extends ADR-0007. *Why:* never fabricate consent.
- **ADR-I — Dev stack: `bts_import`** in `docker/postgres/init/01-roles.sql`, `IMPORT_STORE_DIR` and `IMPORT_TOMBSTONE_KEY` in `.example.env`; `.wiki/dev-environment.md` lists them. Extends ADR-0020.

## 22. Open questions

**This design closes:**
- "Import tooling has no feature card" (with the card below).
- Customer numbers vs imported numbers (§10.2).
- Review flow for imported (archived) catalogue items (§3.4).
- `CustomerCardDto` has no profile origin (§10.3).
- The importer must write `BookingParticipant` (§8.1).
- Imported attendance `CheckInMethod` (`imported`, check-in design §16's open item).
- `ExternalRef` re-pointing on merge; `ExternalRef` erasure, re-run skip, the dry-run count (§10).
- `centre_settings` late-cancel rule outside the DTO (§3.4).
- Map renders per centre, the import half (§14). The rest stays with hosting.

**New:**
- The lawyer's review of §16 item 2, before the first live migration; the fallbacks are written. Owner: owner, with the lawyer.
- The agreed channel for a centre to hand over a file. Owner: owner and hosting; a plain file over e-mail should not be it.
- `ImportFileStore` on object storage. Owner: hosting, with the snapshot store.
- Provisioning `bts_import`, the tombstone key, the daily `import-purge` entry. Owner: hosting.
- A vendor adapter once two centres bring one system. Owner: the second migration.
- Credit expiry when the source states a date of its own (`as_of`). Owner: credit.
- A console for centre self-service (PLT-4, P9).

**Unchanged:** spec §11 item 11 (what centres can export): answered by the first real file; item 10 (processing contract), now also needed before the first migration; item 9 (VAT).

## Card update for `/wiki-sync`

New card `.wiki/features/data-migration.md` through `/change-request`:

- **Status:** Discovery. **Release:** R1 (P3). **Fidelity:** inherit. **Spec:** XC-27, XC-6, XC-20, GDPR-1–4.
- **Mockup anchors:** `screen-centre-suspended`, `screen-platform-centres`, `screen-reception-customer-card`; G-M1–G-M6 once drawn.
- **Plan:** link once LOCKED. **ADRs:** the drafts A–I once landed, plus ADR-0005, ADR-0007, ADR-0008, ADR-0010, ADR-0033, ADR-0034, ADR-0059.
- **Binding invariants:**
  - A batch writes one centre, under forced RLS, with no BYPASSRLS.
  - The importer never reaches the outbox or Keycloak, and commits only to a non-active centre.
  - Every booking gets a participant; every profile a `self` person.
  - Past money never becomes a ledger entry or a `Payment`.
  - Every row of open money loads or blocks; none is skipped silently, and every tenant table is classified in `IMPORT_COVERAGE`.
  - The report and logs hold no personal values.
  - An erased person does not come back; undo ends at go-live.
- **INDEX row:** Data migration | R1 (P3) | Discovery | XC-27 | software-architect, api-dev, web-dev.
- **Other cards:** `payments`, `credit`, `passes-memberships-vouchers` add "import step required (data-migration design §7.7)"; `customer-data-gdpr` notes §15.3.
