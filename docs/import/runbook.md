# Data migration runbook

For the platform operator. Design: `docs/superpowers/specs/2026-10-31-data-migration-design.md`, cited as §N. The field guide and templates for the centre are in this folder.

## Two doors that open one way

- **The centre's `golive`.** After it, `revert` refuses for good, even if the centre is suspended again: customers may have booked and paid, and a restore would delete that. Anything wrong is fixed forward: a new grant, suspend, a new batch, `commit`, `verify`, `golive`. `stage` refuses an active centre that has been used (`CENTRE_OPEN`), so nobody gets a 503 by a mistyped slug, and a suspended centre can't approve a grant, so the grant comes first.
- **The payment gateway's switch to live** (ADR-0126), which the centre's admin makes in the app. It has no way back. It takes back test gateway money with no mail, and money paid in the old system stays paid. `revert` refuses a snapshot older than that switch (`GATEWAY_WENT_LIVE`), because its undo is meant for a centre with nothing real on it. The console's restore stays open, for disaster recovery, and keeps the switch: the merchant rows stay as they are now and the snapshot's test money is taken back again (ADR-0126). Real card money since the snapshot leaves the books while it stays moved, as its dialog warns: the `pre_restore` snapshot holds those rows, and the centre's log counts them.

The two are independent, in either order. Rehearse with test accounts, on a test environment. Agree with the centre that the gateway goes live only after the final load's `verify`, so `revert` stays available to the end of the cutover night.

## Before anything

Where the CLI runs it needs the api's env, with `PLATFORM_DATABASE_URL`, `SNAPSHOT_ENCRYPTION_KEY`, `IMPORT_STORE_DIR`, `IMPORT_TOMBSTONE_KEY` and `VOUCHER_CODE_PEPPER` (the api's own value, or no imported voucher code works), and the `bts_import` role must exist on the cluster (`docker/postgres/init/01-roles.sql`).

- **In the image:** `node dist/import/cli/import.js <command>`. `npm run import --` needs `ts-node`, which the image doesn't have.
- **Limits for a final load:** raise `DATA_JOB_STEP_TIMEOUT_MS` and `DATA_JOB_STATEMENT_TIMEOUT` where the CLI runs, for example `DATA_JOB_STEP_TIMEOUT_MS=7200000 DATA_JOB_STATEMENT_TIMEOUT=2h`. At 3 million rows an export took 61 s and a restore 13 min 26 s, and the defaults (15 and 10 min) leave little margin. A restore that times out rolls back whole. The performance gate ran every step with 2 h.
- **Statistics:** `check` runs `ANALYZE` on staging itself, through `app_import_analyze_staging()` (the import role has no other maintenance right on the shared table). After `commit`, the database owner runs `ANALYZE` on the changed tables, or on the whole database: 2 s at the size below.
- **Freeze deploys during a commit and a revert.** A new api boot marks a running job `INTERRUPTED`, and a changed schema stops a restore.
- **The daily purge** is `node dist/cron/import-purge.js`. It has to be scheduled by hosting.
- **The processing contract** covering migration is signed (spec §11 item 10). Tombstones and dated consents have been past the lawyer (§16).
- **Never put a source file under `api/`.** While `adapt` reads a workbook, `exceljs` keeps plaintext sheets in the OS temp folder, and a killed process can leave one. Run it on the machine that already holds the export, and clear the temp folder if it died.
- The centre admin approves a **support grant** in the app, at most 72 h. `check`, `commit`, `verify` and `revert` take `--grant <id>` to continue a batch on a new one.

## The commands

| Command | Does | Refuses when |
|---|---|---|
| `adapt --profile <json> --in <dir> --out <dir>` | Source files to canonical CSVs. No database. | A value missing from a profile's `map` |
| `stage --centre <slug> --source <label> --grant <id> --dir <dir>` | Creates the batch, stores the files, loads staging. An active centre nobody has used becomes `prelive`. | No live grant, an archived source, an active centre with customers, bookings or orders (`CENTRE_OPEN`), a `--source` the manifest doesn't name (`SOURCE_MISMATCH`) |
| `check --batch <id> [--out <dir>]` | Writes the report, prints its 8-character sha and the counts. Touches no live table. | An archived source, a batch being written |
| `commit --batch <id> --report <sha8> --accept-skips <n>` | Snapshot, then writes. Run it again to resume. | Stale report, wrong skip count, active centre, a file this release can't load, a centre's modules changed since the check (`MODULES_CHANGED`) |
| `verify --batch <id> [--out <dir>]` | Compares live tables with the source. Exit 1 on any difference. | Not committed, purged, already live |
| `revert --batch <id>` | Suspends, waits 65 s, restores, marks `reverted`, back to `prelive`. | See "Undo" |
| `golive --centre <slug> [--confirm] [--drop-pending]` | Runs the gate. With `--confirm`, opens. | See "Go-live" |
| `prelive --centre <slug>` | Suspended back to `prelive`, while a batch holds the centre. | Nothing holds it: reactivate in the console |
| `archive-source --centre <slug> --source <label>` | The old system is off: tombstones go, and the source takes no more. | A batch of it half written |
| `grant-check --batch <id>` | Tests a grant and the role, changes no data. | |
| `templates [--out <dir>]` | Writes the field guide and the templates. | |

Every refusal prints a code and what to do, and exits 1. Console output and the report hold no person's value. Check the first real profile: a source using an e-mail or a birth number as its id would put a personal value in the report.

## Mapping profiles

A `map` is a closed list. Unmapped values stop `adapt`, by design, because it means someone hasn't looked at them. That holds for `surface` too: **a profile with a `map` on `surface` refuses an unmapped value at `adapt`.** A profile that wants free text through drops the map, and then `check` matches it to a preset and keeps anything else as a named `other`, with `SURFACE_KEPT_CUSTOM` in the report.

## Reading the report

`check` writes `import-report-<batch>.xlsx` to `--out` or the working directory. It may go to the centre by ordinary mail (§6).

**Warnings on a first load are expected to be many.** They now include `SPORT_MATCHED`, `SPORT_DOUBTFUL`, `SPORT_KEPT_CUSTOM`, `SPORT_ALSO_LIVE`, `SURFACE_MATCHED` and `SURFACE_KEPT_CUSTOM` for activities and courts the load creates. A row adopted on a later load writes nothing and carries none of these. The Fix sheet and the Will-not-be-moved sheet are what need action.

The After-go-live sheet says what will happen, counted as of the cutover: reminders in the first 24 h (without bookings made inside their own lead, whose customer was told at booking), student notices of the first 14 days (statuses ending 11 to 28 days after the cutover, of a group the admin has unarchived by then), profiles the first night's job anonymises, customers refused online booking for a debt, pairs with one phone, customers with no e-mail. Tell the centre.

**A module that is off.** The report says what an off module means for each row, and sheet 6 has one line per off module with rows.

| Code | Means | What to do |
|---|---|---|
| `MODULE_OFF_LIVE`, blocker | A row is live in that module: an upcoming booking, a played one short of its amount, a debt, a pass with uses left, a membership, a voucher with value, a credit balance. Not ended means at the cutover. | Turn the module on in the console and run `check` again, or settle the row in the old system and stage again. |
| `MODULE_OFF_HISTORY`, warning | The row moves and doesn't show until the module is on. | Tell the centre. |
| `MODULE_OFF_CONFIG`, warning | Settings move and stay hidden. | Tell the centre. |

The import meets no module guard, so nothing else stops these rows. The other way round: import with everything on and then switch off, and the console refuses, where imported rows count like any others and imported history doesn't.

**More paid than a booking costs.** `PAID_ABOVE_AMOUNT` blocks a future booking and skips a played or no-show one. A cancelled one is left alone: the amount may have come down with the money not gone back yet. If a customer really overpaid a future booking, settle the difference in the old system before the export, or move the difference as a row of `credit_balances`.

**Credit and debts on a second load.** A changed balance or debt moves by a second `opening_balance` for the difference, and the sum stays the source's figure. `MONEY_CHANGED_AFTER_LOAD` blocks when it can't: the account or debt already holds something else (spent, refunded, paid, waived, written off), a person of several source ids isn't named whole in the file, or the profile was merged away. Settle it by hand in the old system and here, then make the file agree. A changed date with the same sum blocks nothing. A debt can't change its customer, its booking or its kind: that also blocks, so give the old row an amount of 0 and list a new row under a new id. `DEBT_BOOKING_INVALID` blocks a debt naming a future booking, which owes for itself, or someone else's booking. An erased person's credit doesn't load: the report states it as one figure, and `verify` reconciles the old system's total against it.

**Vouchers and passes on a second load.** A changed voucher moves by a second `opening_balance`. A changed pass moves by an `opening_balance` `PassUse` per activity and, with a value, a second `opening_balance` entry. Both only while nothing else stands on it: once it is spent, drawn or voided, another figure is `MONEY_CHANGED_AFTER_LOAD`, and a person settles it. Another end date, a length or a face value follow and post nothing, even then. These can't follow at all, whatever was used: a voucher's code or product, and a pass's customer, product or the activities it covers. A new row under a new id can say it. A membership's dates follow, and its customer or product blocks in the same way.

**What holdings need from the file.** `products.csv` has one row per service of a pass and at least one, and a membership product names its `period_months` and a `group_id` of a group with `join_rule = membership`, or `CONFIG_INVALID` says which column. A voucher product has VAT 0. A row naming a product of another kind is `HOLDING_PRODUCT_KIND`. Products land **archived**, as activities do: holdings keep working, and nothing goes on sale until the admin restores it in `prelive`. Discount codes land live, with `uses_remaining` as their limit. `DISCOUNT_CODE_SHORT` only warns: archive the code after opening if you don't want it. `MEMBERSHIP_GROUP_HELD` means the membership moves with no second group row, since a row already gives that group on those days.

**A booking with money taken here stays as it stands.** Once a booking holds anything the import didn't post, a card at the desk or a refund, even with its status unchanged, the source no longer owns it. A later load keeps it and reports `BOOKING_CHANGED_KEPT` by row, and under `fullExport` a booking gone from the file stays too, with no deletion line. Read each one against the old system: what the source says about it is not applied. `verify` counts such a row as not moved, and its `bookings_overpaid` line must be 0: it counts bookings holding more money than they cost, which the equity identity can't see, because that reads only what the import posted.

**Document numbers.** `DOCUMENT_NUMBER_STRAY` is a warning, by row. The document loads with its number and doesn't move the series, because a series only goes up and nothing brings it back, whether a restore or the settings. A number moves a series only when its digits are exactly the pattern's width, and, with `{YYYY}`, its year is its own document's and not past the cutover's. If the source really printed such a number, for example `F-1000` after `F-999` on `F-{NNN}`, nothing fails: a new document skips any number a document of the centre already holds, so it is never printed twice, also when a later year restarts the series at 1. Raise the series' next number in the settings only if you want the next document to continue above it. An older year the series has left isn't a stray, and it says nothing.

**A person erased between `stage` and `commit`.** Their staged rows go at once, and a document's number goes with its row: the role that erases can't read or change a row's content, so unlike someone erased before `stage`, this number isn't there for closing to count. If that was the highest number of its series, nothing fails, but nothing here holds that number either: a new document skips only a number a document of the centre already holds (`NumberSeriesService.next`), so it would take this one, printed already by the old system. `commit` refuses such a batch with `REPORT_STALE`: before checking again, compare each series' next number with the highest number in the source's `billing_documents` file, and raise it in the settings if it is lower.

**Short voucher codes.** A code is counted without spaces and dashes. Under 6 characters, `VOUCHER_CODE_SHORT` blocks: it can be guessed, nothing of it is kept, and the centre reissues those vouchers, each holder getting a new code that the file then names. From 6 to 15, `VOUCHER_CODE_WEAK` warns by row and the voucher loads and works by its printed code, because those vouchers are already in customers' hands. Under 8 it keeps no last four, which would be most of the code, so the desk and the customer's screens show it without them. Its stored hash, in staging and on the voucher, is an HMAC keyed with the deployment's `VOUCHER_CODE_PEPPER`, as every voucher code hash written now is: a copy of the database or a snapshot alone doesn't give a short code back. Whoever also has the pepper can still try every short code in seconds, so the pepper lives only in the secret store, and a short code stays weaker than ours: don't hand those codes out again after opening. 16 or more is what we generate. Staging never holds a code, from `stage` on; only the encrypted store keeps the source file, by design, until the purge.

**A number series past the cutover.** `SERIES_YEAR_PAST_CUTOVER` blocks a `number_series.csv` row whose `year` is later than the cutover's year, in the centre's zone: a series only moves up, so it would never come back. Give the year the series is in now.

**Vouchers are bearer money.** A file row names nobody, so no erasure reaches one: whoever holds the old paper can spend it, and its code is matched by hash, in any case and with any spaces or dashes. `VOUCHER_CODE_REPEATED` blocks two rows that are one code as the gate reads it. A code live here under no ref of this source is adopted when it holds the file's figure, and blocks when it doesn't. The customer sees no imported voucher in the account, because it has no purchaser. It works at the desk and at checkout by its code. **A void of an imported pass or voucher answers `HOLDING_NOT_REFUNDABLE`:** the old system took the money, and it refunds outside. Voiding an imported membership doesn't void the free-time passes the file loaded beside it: void those passes on their own.

**A booking that changed hands.** `BOOKING_PARTY_CHANGED` blocks a booking we hold whose customer or activity changed in the source. The file can say it another way: give the original row status `cancelled` and `paid_amount` 0, and list the booking as a new row under a new id, with what was paid. `commit` then cancels one and creates the other in the same place. A booking the source cancelled doesn't block, since it owes nothing.

**A booking the source brought back.** `HISTORY_BECAME_FUTURE` blocks a booking we moved as past or cancelled that the source now has as upcoming. History never changes (`booking_imported_history_guard`), so it would be lost, with what was paid. Leave the original row as it was, and list the booking as a new row under a new id.

**The e-mail of someone erased here.** A tombstone by id is that person: the row stays out, and it only counts. A hit on the e-mail alone is not proof, because two people can share a mailbox:

| The row | Code | What happens |
|---|---|---|
| Its id has a ref under this source | `ERASED_EMAIL_DROPPED`, warning | The erasure took that person's own refs, so this is someone else. They load with no e-mail. |
| A new id, nothing open | `ERASED_EMAIL_NOT_MOVED`, warning | It may be the same person, so it stays out. If it is someone else, blank the e-mail in the file and stage again. |
| A new id, with a future booking, credit, a debt or a pass | `ERASED_EMAIL_OPEN_MONEY`, blocker | Find out who it is in the old system. Someone else: blank the e-mail in the file. The same person: settle the money there and remove their rows. Stage again. |

The erased person's e-mail comes back on nobody. Only rows found by id count as erased in the report.

## Cutover day (§8.7)

Times are examples for a centre closing at 22:00 and opening at 07:00.

**How long each step takes,** measured by the performance gate (G1, design §11) for 20 000 customers, 500 000 bookings (5 000 future), 420 000 visits, 95 000 past payments, 50 000 documents with 500 PDFs, on a dev machine with PostgreSQL in Docker. Plan on twice these on unknown hardware, and measure the rehearsal.

| Step | First load | Final load, 2 % changed |
|---|---|---|
| `stage` | 1 min | 1 min |
| `check` | 8 min | 11 min |
| `commit`, with its snapshot | 10 min | 3 min |
| `verify` | 1.5 min | 1.5 min |
| `ANALYZE` by the owner | seconds | seconds |
| `revert`, if needed | 5 min | 11 min, with the 65 s wait |

So the final load, from a fresh export to `verify`'s last line, is about 17 minutes plus `adapt`, which G1 didn't measure (it starts from canonical CSVs). The CLI's resident memory peaked at 838 MB: give it a machine with 2 GB free. The database grows by about 4 GB for the first load and 1 GB more for the final one while its staging is held: about 3 GB of it is staging, which the purge frees for reuse after 30 days.

| When | Who | Step |
|---|---|---|
| T−21 d | Centre, operator | Contract signed. Encrypted first export. Mapping profile written. |
| T−20 d | Operator | `adapt`, `stage`, `check`. Report to the centre, with how many old customers the first night's job will anonymise. |
| T−20…−8 d | Centre | Fixes data, repeat until the report is clean. Admin sets up courts, hours, prices, staff (invited fresh). |
| T−7 d | Operator | **First load:** `commit`, `verify`. The centre is `prelive`. |
| T−7…−1 d | Centre | Reviews archived and draft items, trains reception on real data, spot check. A staff test booking is cancelled again before go-live. |
| T−1 d | Centre | Tells customers the date and how to sign up with the same e-mail. **The centre's own message: we send nothing.** Old online booking closes. |
| T 22:00 | Centre | Last desk booking. **Old system frozen.** Control totals read off its screens into the manifest. |
| T 22:15 | Operator | Fresh full export, `adapt`, `stage`, `check`. |
| T 22:45 | Centre, operator | Report read together. A blocker is fixed or the cutover is called off, which is cheap. **Last point of no cost.** |
| T 23:00 | Operator | **Final load:** `commit` (snapshot first), `verify`. The database owner runs `ANALYZE` on the changed tables. |
| T 23:45 | Centre | Spot check of the 20 ids `verify` printed, each opened beside the old system. Note it in the support case. |
| T 06:30 | Operator, centre | `golive`, read what it says, then `golive --confirm`. It reaches the public site within a minute. |
| T+0 07:00 | Reception | Open. |
| T+1 d | Operator | Watches bounces on reminders, the first anonymisation run, the duplicate list. |
| T+30 d | System | Source files and staging purged, 30 days after `committedAt`. A half-written batch stays and is logged. The report goes at 120 days. |
| Old system off | Operator | `archive-source`. No further re-import from it. |

**If it fails at 02:00:** `revert`, and the centre stays on the old system on Sunday. It was only frozen, never changed, so going back costs a day.

## Closing

`commit's` last transaction advances the customer number sequence again and moves every number series above the highest number in `billing_documents.csv` that fits its pattern, by pattern and not by kind, with skipped rows and erased people's rows counted, because those numbers were printed. A `{YYYY}` series moves on to a later year it finds there, and never back to an earlier one. A number nothing here can print again, such as 11 digits or more, doesn't move a series. A restore keeps the higher value. The audit entry of `commit` says `seriesRaised`. An imported document has no series, order or snapshot, and it is never drawn again: its PDF is the source's, or there is none and the download answers 404. A PDF above 20 MB, missing, or not starting as a PDF skips its row at `check`.

## When a commit stops

`failureCode` reads `CHUNK_FAILED:<file>:<from>-<to>:<sqlstate>`. It names a chunk, not a row, because Postgres's own message quotes values. Earlier chunks stay, and the centre stays closed. Fix the cause and run `commit` again: it resumes on the same snapshot. Or `revert`.

- **A half-written batch isn't purged.** A batch that is `committing`, `failed`, or re-checked after failing is kept past its 30 days, because every command refuses a purged batch and the gate refuses a half-written one. The daily purge logs `IMPORT_PURGE_HELD_BACK` with the batch ids until it is settled, so watch for it: this is personal data past its retention. The way out is `commit`, which resumes, or `revert`. If the snapshot has expired (`SNAPSHOT_GONE`), `check` and `commit` still finish it.
- `COMMIT_RUNNING`: another process holds the centre's session lock. It waits 30 s, then says so.
- `MODULES_CHANGED`: the console's module switches moved since the check, either way, so the report no longer says what this load means. Run `check` again. A batch left `committing` by a dead run can't be checked: set the switches back and run `commit`, or `revert`.
- `bookings` applies every change of court, time and status, and every cancellation of a booking gone from a full export, in one transaction ahead of its chunks. So a new booking can take a place the load frees, and two imported bookings can swap courts. A `23P01` now means a real collision that `check` could not see, such as a staff booking made after the check: `check` again.
- `billing_documents` writes a chunk's PDFs to the document store just before the chunk's transaction, under the row's own id. A resume writes the same file again, and `revert` removes any file no row came to name. So a run that died leaves a file with no row until one of those two runs.
- An export that dies with its process leaves an encrypted `<id>.snapshot.tmp` in the snapshot store. Nothing sweeps it: delete it by hand.

## `verify`

Every line reads source, not moved, expected, found, difference. **Every difference must be 0,** or `golive` refuses. The last sheet of the report has them all; the console collapses a court and a day that agree.

- A booking staff moved or cancelled since the load counts under "not moved": what is live is what they did.
- A person erased since the load has left staging, so it isn't a difference.
- `vouchers_amount`, `passes_value` and `passes_uses` compare the file with what the **opening** wrote, so a spend or a draw since is no difference. A row reading another figure than its file at `vouchers_per_row` or `passes_per_row` is a real one: stop and find out.
- A void of an imported voucher, pass or membership before go-live is no difference: the opening stands, and the identity takes what the void gave back against `migration_equity`. A repeat load leaves it voided, or blocks with `MONEY_CHANGED_AFTER_LOAD` if the file says another figure, code or end.
- `verify` after go-live refuses. It would compare with what customers have done since.

## Undo: `revert`

It restores the batch's `pre_import` snapshot: **everything at the centre goes back to that moment, including what staff did in `prelive` since,** apart from what must survive (below). It asks everything first, and a refusal leaves the centre as it was:

| Code | Means |
|---|---|
| `UNDO_WINDOW_CLOSED` | The centre has been active since the snapshot. Reactivating in the console counts as well as `golive`, and suspending again doesn't reopen it. |
| `GATEWAY_WENT_LIVE` | The gateway switched to live after the snapshot. |
| `LATER_BATCH_WRITTEN` | Revert the later batch first. Then this one can go too. |
| `SNAPSHOT_GONE` | Expired (`SNAPSHOT_RETENTION_DAYS`) or missing. Fix forward. A first load's snapshot must outlive the seven days to cutover. |
| `SCHEMA_CHANGED` | A deploy changed the schema since. Fix forward. |
| `DATA_JOB_RUNNING` | A commit or another job holds the centre. |
| `NOTHING_TO_REVERT` | The batch wrote nothing, or was reverted already. |

Then it suspends and waits 65 s, because the api caches a centre's status for 60 s and a staff write from that cache must not land during the restore. Plan for the wait plus the restore's own time.

**What survives a restore:**
- **Tombstones** of people erased since, because a re-import must not bring them back. Their erasure re-applies too.
- **Consents people gave** since. Those the import wrote go with it.
- **Audit entries**, because the log is append-only.
- **Staging,** so a corrected re-commit needs no new `stage`. It always needs a new `check`.
- **Number series** stay at the higher number, because a printed number is never issued twice.
- **Access taken away.** A staff member the snapshot also holds keeps the role, permissions and deactivation they have now, and a tablet revoked since stays revoked.
- **What was decided about a customer.** A customer the snapshot also holds keeps the block, trusted pay later, the lifted booking limit and the `reminder_emails` setting they have now, whichever way each went. The author of a block whom the snapshot doesn't hold comes back deactivated, to name it. A block an import wrote goes with the import, unless someone has edited that customer since. A customer added since goes with the snapshot, and any block with them.
- **Watches removed.** A watch removed since the snapshot stays removed, so it sends no e-mail. A watch added since goes with the snapshot.
- **Support grants,** as they are now, because they are the centre's decision and a restore needs no grant. Revoked and declined stay so. One approved since keeps its approval and its own `validUntil`, on the centre's list, where it can still be revoked. A live grant only the snapshot holds comes back revoked. The batch holds the grant it held then, so continue with `--grant <id>` if that one is no longer live.

**What comes back as it was, so do it again:**
- **A source archived after the snapshot is unarchived.** `revert` says so with a count: **run `archive-source` again.**
- **Staff invited after the snapshot (except a block's author, above), and a batch staged after it, are gone.** The purge removes that batch's staging rows and files at once.

**After a revert:** the batch is `reverted`, the centre `prelive`. Run `check`, then `commit`, which takes a new snapshot. A batch that was the only one holds nothing any more, so the centre can leave `prelive` through the console's suspend and reactivate, if it should open with no import at all. After reverting a forward fix on a centre that had been live, the same two console steps put it back in service.

**If the restore stops,** with `RESTORE_FAILED: <code>`, the centre stays suspended and the batch is what the restore left. Fix the cause and run `revert` again: it finds the snapshot from its own audit entry, even if the batch has lost it. To let staff back in meanwhile, `prelive`, if a batch still holds the centre. A centre can't open or return to `prelive` while erasures haven't been applied again (`ERASURE_REAPPLY_FAILED`). A restore row left `running` by a killed process clears at the api's next boot.

## Go-live: `golive`

The gate refuses, listing all of these at once:

| Code | Means |
|---|---|
| `LAST_BATCH_NOT_COMMITTED` | The newest batch of the centre, even if merely staged or reverted, isn't committed. Going live on an older load is not something to do by accident: run the newest through, or stage a new one. |
| `NOT_VERIFIED`, `DIFFERENCES` | Run `verify`, and explain every difference. |
| `BATCH_HALF_WRITTEN` | A batch is `committing`, `failed`, or re-checked after failing. Finish or revert it. |
| `FUTURE_BOOKING_ON_ARCHIVED` | Created courts and activities land archived. The admin unarchives those with bookings. |
| `ACTIVITY_WITHOUT_PRICES` | A live, bookable activity has no published price list valid today. One that only starts later doesn't count. Imported lists land as drafts. With Rezervace off nothing is bookable, so it asks for nothing. |
| `PENDING_OUTBOX` | Staff caused messages in `prelive`, which would go out at opening if younger than 48 h. Use `--drop-pending` to end them `skipped`, `stale`. |
| `HELD_BOOKING` | Finish or cancel it. |
| `MODULE_OFF_LIVE` | An off module holds live items, named with counts, by the readers of the console's own refusal. A policy refunding to credit counts for Kredit. Turn it on in the console, or settle them. |

**Imported products land archived, and the gate doesn't ask about them:** a centre that hasn't restored the ones it still sells opens selling nothing. Have the admin go through Produkty before this step.

Without `--confirm` it runs the gate and changes nothing. With it: `active`, `wentLiveAt` on every committed batch, an audit entry. The console's reactivate refuses a centre a batch holds (`IMPORT_IN_PROGRESS`), so nothing skips this gate.

**After go-live, nobody hears about the move from us.** The outbox holds no row until the first job. Imported future bookings then get the reminder and can be cancelled, moved and checked in like any others, on purpose (§9). History gets nothing. Imported e-mails are unverified, so some reminders bounce, which is the T+1 d watch.
