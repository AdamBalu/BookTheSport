# Dev environment

Stack-up commands, ports and test identities for BookTheSport. Seeded by `/setup-project` from the scaffold reports (2026-10-29).

## Stack up

```bash
docker compose up -d                    # repo root: PostgreSQL + Keycloak (realm "bookthesport" imported on first start)
docker compose ps                       # wait for both "healthy"
cd api && cp .example.env .env          # once; placeholders only
npm install && npm run migrations:run   # runs as the owner via MIGRATION_DATABASE_URL
npm run seed                            # idempotent demo centres jih, sever, skript, vychod, stena (dev/test/local only)
npm run start:dev                       # bind address is HOST in .env (ADR-0013)
cd web && npm run dev                   # Vite on :5173; open http://jih.localhost:5173 (sever, skript too)
cd mobile && npm run web                # RN Web on :8081
# realm re-import or new roles init script: docker compose down -v && docker compose up -d (wipes the dev DB)
cd e2e && npm run test:web              # Playwright regression specs against the running stack (1 worker; env E2E_WEB_PORT, E2E_BROWSER_CHANNEL, E2E_KEYCLOAK_URL, E2E_MAILPIT_URL)
node scripts/test-stack.mjs up 7         # repo root: an isolated stack per agent or shard; see "Test stacks" and e2e/README.md
```

## Ports

| Service | Port |
|---|---|
| PostgreSQL: db `bookthesport`; owner `bookthesport` (migrations, seed); runtime role `bts_app`; platform role `bts_platform` (BYPASSRLS); `bts_identity_writer` (NOLOGIN, owns `app_sync_user_account` — dropping it needs `REASSIGN OWNED` first); `bts_customer_search` and `bts_customer_erasure` (NOLOGIN BYPASSRLS); created by `docker/postgres/init/01-roles.sql` on a new volume (on an older volume: `CREATE ROLE bts_identity_writer NOLOGIN;`, and see "Customers and reception in dev") | 5432 |
| Keycloak (admin console admin/admin, dev only) | 8180, health 9180 |
| api (`/health`, `/swagger`) | 8080 |
| web (Vite; `/api` proxied to `API_PROXY_TARGET`, default `http://localhost:8080`, Host kept) | 5173 |
| mobile (RN Web; the only port in the mobile client's redirect URIs) | 8081 |
| Mailpit (SMTP / UI) | 1025 / 8025 on 127.0.0.1 |
| Comgate simulator (`npm run fake:comgate`, `FAKE_COMGATE_PORT`) | 8091 |
| A test stack `n`: api / web / Comgate simulator | 127.0.0.1:`8300+n` / 127.77.0.`n`:5173 / 127.0.0.1:`8600+n` |
| The owner's live copy: never bind, never stop | 4173, 8113–8115 |

## Test users

Realm `bookthesport`; clients `bookthesport-web` and `bookthesport-mobile` (public, PKCE S256). Password = username. Staff need an OTP code: `cd e2e && npm run -s totp -- <user>` (raw secret `bts-dev-totp-<user>`).

| User | Realm roles | In the database |
|---|---|---|
| test-customer | — | profiles at jih and sever (different phones) |
| test-claimer | — | unclaimed desk profile at jih (reset by every seed run) |
| test-reception | staff | jih reception |
| test-reception-refund | staff | jih reception with Refund and Export |
| test-centre-admin | staff | jih centre admin |
| test-invited-reception | staff | jih reception, invitation pending (no password, no OTP) |
| test-platform-admin | platform_admin (composite of staff) | none |
| test-customer-trusted, test-customer-limited, test-customer-debt, test-customer-watch | — | jih booking customers (profiles 103–106: pay-later trusted, at the limit, in debt, with a watch) |
| test-customer-blocked | — | Petr Dvořák, blocked at jih, profile at sever not blocked (subject …107) |
| test-customer-dup | — | Tomas Cerny, the account side of the Černý duplicate pair (subject …108) |
| test-customer-erase | — | Erika Mazalová, profiles at jih and sever (subject …109; ADR-0090). "Delete everywhere" runs on a fresh user, never this one |
| test-sever-admin | staff | sever centre admin |
| test-sever-reception | staff | sever reception (subject …206) |

The booking seed's filler bookings belong to the desk profile Martin Krátký (jih, no account). Adding realm users without downtime: Keycloak admin API `partialImport` with users only and `ifResourceExists: SKIP`. The Keycloak container bind-mounts `keycloak/realm-export.json` and the theme from the main checkout; never recreate it from a worktree. A theme change reaches the shared Keycloak only when the main checkout's folder is refreshed, since agents work in worktrees: from a checkout of the commit, `git archive HEAD keycloak/themes/bookthesport | tar -x -C <main checkout>`. A realm re-import drops runtime-added centre hosts; `web-hosts-ensure` restores them.

Dev token for curl (staff):

```bash
CODE=$(cd e2e && npm run -s totp -- test-reception)
curl -s -X POST http://localhost:8180/realms/bookthesport/protocol/openid-connect/token \
  -d grant_type=password -d client_id=bookthesport-web \
  -d username=test-reception -d password=test-reception -d totp=$CODE
```

Mail from Keycloak lands in Mailpit (http://127.0.0.1:8025). The api's admin client is `bookthesport-api-admin` (dev secret in `api/.example.env`). Overlapping sign-in attempts of one account within about 150 ms get 401 ("Neplatný kód ověřování" on the code page), then Keycloak's quick-login lock of 5 s (`quickLoginCheckMilliSeconds` 100, measured on the dev realm); sequential attempts are fine. Ten failures lock it. OTP codes are reusable on this realm.

## Centres in dev

Seeded centres: `jih` (CZK, cs, custom domain `sportcentrum-jih.test`), `sever` (EUR, en), `skript` (name contains `<script>`, for XC-19), `vychod` ("Bowling Východ", CZK, cs, no racket sport, no price list: it proves the dots, the generic icon and a named surface), `stena` ("Boulder Stěna", CZK, cs: Rezervace, Poukazy, Kredit and Benefitní karty off, non-bookable activities, on the Comgate simulator's second merchant; its people hold fixed entry codes, `STENA_ENTRY_CODES`, so a desk check needs no phone). Every seed run writes all eight module flags back, so a switch a tester flipped returns. Web: `http://<slug>.localhost:5173`; bare `localhost` shows "Centre not found". api directly: `curl localhost:8080/c/jih/centre-context` (path prefix, dev only) or `-H 'Host: jih.localhost'`. api env keys: `HOST`, `CENTRE_BASE_DOMAINS`, `CENTRE_PATH_PREFIX_ENABLED`, `TRUST_PROXY`, `RATE_LIMIT_*` (see `api/.example.env`).

## Caveats

- Seeding doesn't register a centre's hosts with Keycloak. After adding one on a running Keycloak, the live copy included: `cd api && node -r dotenv/config dist/cron/web-hosts-ensure.js`. `keycloak/realm-export.json` holds them for a fresh import.
- Agents cannot stop processes (the permission classifier blocks it): start dev servers bounded, e.g. `timeout 900 node dist/main` or `timeout 900 npx vite`.
- agent-browser has hung after the Keycloak redirect; Playwright with `E2E_BROWSER_CHANNEL=chrome` or the built-in browser pane are the ways to do real-login checks, and every plan since notifications uses Playwright.
- A process killed from outside reports exit 127 here, so 127 is not a failure of its own. A stack's process logs `[test-stack] … exits with code` when it ends by itself (`scripts/stack-exit-log.mjs`); a log with no such line means something outside stopped it.
- Agents with a harness worktree can't use scratchpad worktrees; use the harness one. Leftovers under `.claude/worktrees` and `bookthesport_smoke_*` databases can be cleaned when idle.
- Playwright's bundled Chromium is not installed: run `npm run test:web` with `E2E_BROWSER_CHANNEL=chrome`.
- Docker Desktop after an unclean restart: stale AF_UNIX sockets ("The file cannot be accessed by the system") in `%LOCALAPPDATA%\Docker\run` and `%LOCALAPPDATA%\docker-secrets-engine` crash the backend. `del` fails; move the folder aside and recreate it. `.old-*` folders there can go. It recurs: Docker went down again on 2026-11-02 under overlapping runs, with the same fix.
- Live copy: `live/web/.env.local` holds `API_PROXY_TARGET`. TaskStop leaves node children, so check ports and loops after it.
- A phone on the LAN reached a dev stack only through a proxy kept in one session's scratchpad; nothing in the repo provides that route.
- If an old Vite holds `[::1]:5173`, bind a new one to `127.0.0.1` and use `E2E_HOST_RESOLVER_RULES='MAP *localhost 127.0.0.1'`.

## Centre look in dev

- Uploaded files live in `api/.data/documents` (`DOCUMENT_STORE_DIR`, gitignored); the seed writes jih's logo and photos there.
- `KEYCLOAK_PUBLIC_ORIGIN` (default `http://localhost:8180`) is the only origin allowed to read `/centre-context` cross-origin.
- `MAP_TILE_*` configure the static map; saving a point fetches 6 OSM tiles (dev, low volume).
- `PUBLIC_WEB_SCHEME` / `PUBLIC_WEB_PORT` build invitation links (dev: http + 5173).
- The api's Keycloak client is scoped with fine-grained admin permissions; to give it a new ability, edit the `admin-permissions` permissions, not realm-management roles.

## Several agents at once

- Agents share one git index: commit from a private index rebuilt from the current `HEAD` right before committing, check `git diff --cached --name-only HEAD` lists only your paths, and commit only if `HEAD` did not move. Two commits built on an old `HEAD` silently reverted other work on 2026-10-29/30.
- Run snapshots (`git archive HEAD`) in a uniquely named scratchpad folder and never delete other folders there.
- A Vite run from a snapshot with a linked `node_modules` needs `server.fs.allow` widened or fonts fail; keep its `cacheDir` outside the tree (ESLint otherwise lints it).
- `E2E_WEB_ADDRESS` is needed when the web server binds a 127.0.0.x address other than localhost.
- GitHub Actions CI is disabled to save the owner's Actions minutes; the local `npm run verify` / `node scripts/verify.mjs` is the gate.
- After every commit, check that `git rev-parse HEAD^` is the `HEAD` the private index was built from. If not, the tree may have dropped another task's work: fix forward with a commit that puts it back (the catalogue web commit once dropped the public hours card this way), never a reset.
- Read a shared document before writing it and change it with an edit of what you read; never open it for writing first or rewrite it wholesale. The LOCKED plan of resources-opening-hours was emptied twice by scripts that truncated it before reading.
- Keycloak's web redirect URIs allow only port 5173 (and 4173). Several agents each bind Vite to their own loopback address (`npx vite --host 127.0.0.<n> --port 5173`) and run Chrome / Playwright with `--host-resolver-rules="MAP *localhost 127.0.0.<n>"` (`E2E_HOST_RESOLVER_RULES`, plus `E2E_WEB_ADDRESS=127.0.0.<n>`), so every agent keeps the allowed port.
- Ports 4173 and 8113–8115 run the owner's live copy: never bind them and never stop those processes. Refresh its api and web together, with `COMGATE_*` set (web from main needs the matching api), and add any new cluster role first.
- In a shared file, stage HEAD's version plus your own hunk (built as a blob), never the working copy: a whole-file stage once swept another agent's uncommitted hunk into a commit.
- A land command chains commit, rebase, gate, push and `update-ref` with `&&` and checks the rebase status: a land hid a rebase conflict twice.
- Commits made from worktrees and moved onto `main` with `git update-ref` leave the main checkout's files stale; the permission classifier blocks an agent's `git checkout HEAD -- <path>` there, so ask the owner before restoring it.
- The main checkout's `api/.env` may lack newer keys (e.g. `SNAPSHOT_*`); in a worktree, copy the `.example.env` values into its own `.env`.

## Platform console in dev

- Open `http://platform.localhost:5173` (Keycloak also allows `:4173`) and sign in as `test-platform-admin` with its code.
- The api needs `PLATFORM_HOST`, `PLATFORM_DATABASE_URL` and the `SNAPSHOT_*` keys; copy them from `api/.example.env` into an existing `api/.env`, or the api does not boot. Stage and production refuse the placeholder key.
- Snapshots are written to `api/.data/snapshots` (`SNAPSHOT_STORE_DIR`), readable only with the key id they were made with.
- The seed has `zapad` suspended.
- Cron tasks: `node dist/cron/<name>.js`; in dev `node -r ts-node/register -r dotenv/config src/cron/<name>.ts` (`staff-role-reconcile`, `web-hosts-ensure`; tenant tasks are under "Customers and reception in dev").
- e2e: `hostApi` reaches centre hosts through the Vite proxy with a `Host` header; `platform-snapshots.spec.ts` needs docker CLI access to the PostgreSQL container (`E2E_PG_CONTAINER`, default `bookthesport-postgres-1`).
- A web run from a git worktree needs `npm run generate-api` first (`web/src/api` is gitignored).
- After another agent commits from a private index, the shared index looks stale (phantom deletions); `git reset -q` refreshes the index without touching files.

## Catalogue in dev

- `@date-fns/tz` is the api's only date library; only `api/src/catalogue/availability/local-time.ts` imports it (depcruise `local-time-only-in-catalogue`).
- The seed (`api/prisma/seed/catalogue.seed.ts`, ids in `CATALOGUE_IDS`) builds jih's catalogue, hours and holidays per the design §9 and sever's "Tennis"; each run resets `archivedAt` / `deletedAt` of the seeded rows.
- The seeded Squash Kurt 4 closure is the next Wednesday strictly after today, 15:00–18:00, recomputed on every run with the same id. Never assert its date literally; derive it (`nextWeekday` in `e2e/web/support/catalogue.ts`).
- `e2e/web/support/catalogue.ts`: `SEED` ids, `centreClient` (api calls as a test user), `expectApiError`, centre-calendar helpers (`centreToday`, `addDays`, `nextWeekday`, `centreInstant`, `localRange`), `pickDate`, `expectThemeColour`. Rows a spec creates carry `QE_PREFIX` ("QE "), so a spec sweeps what an interrupted run left behind.
- Staff evidence for hours, seasons and the horizon: `GET /catalogue/availability` as test-reception (dates in the centre's calendar, at most 31 days).

## Real-PostgreSQL smoke run

- `cd api && npm run test:e2e:pg` runs the same `createTestApp` on the dev compose PostgreSQL (about 1 min; not in `verify` or CI). It creates `bookthesport_smoke_<pid>`, migrates it with `prisma migrate deploy`, copies one database per test app with `CREATE DATABASE … TEMPLATE`, connects as `bts_app` / `bts_platform` and drops them all at the end; it never touches `bookthesport`.
- Logins come from `api/.env` (else `.example.env`); the cluster roles from `docker/postgres/init/01-roles.sql` must exist. No PostgreSQL → `SKIPPED`, exit 0.
- Curated suites are listed in `api/test/config/jest-e2e-pg.json`; pg-only cases live in `api/test/pg/`. A suite that maps a constraint violation belongs in the list (the adapter break was caught only by a suite that ran here). One suite: `npm run test:e2e:pg -- --testPathPatterns=<name>`. For `npm run test:e2e` too: a bare path after `--` selects nothing, because the trailing `--setupFiles` swallows it.
- A killed run leaves `bookthesport_smoke_<pid>*` databases; drop them as the owner.

## api e2e memory

- `test:e2e` runs 2 workers (`maxWorkers`, `api/test/config/jest-e2e.json`), each restarting above 2 GB of heap (`workerIdleMemoryLimit`), with ts-jest in transpile-only mode. 4 workers took 14.6 min; 2 is unmeasured. `test:e2e:pg` still runs `--runInBand`.
- Two leaks are fixed and must stay fixed: MSW frees but never closes HTTP parsers, so `api/test/config/msw.setup.ts` closes them (keep it while `@mswjs/interceptors` only calls `parser.free()`); the V8 compilation cache retains `eval` / `new Function` contexts, so `test:e2e` and `test:e2e:pg` run `node --no-compilation-cache`. A larger `--max-old-space-size` is not a fix.
- Some spec files still retain a context (about 105 MB each), cause unknown; the worker restart contains it.
- Check: run jest with an explicit `--runInBand` through `node --expose-gc … jest.js --logHeapUsage`.
- A spec that fires parallel supertest requests calls `app.listen(0, '127.0.0.1')` first, or supertest starts the server per request and piles up listeners.
- Web vitest runs at `maxWorkers` 50% with a global `testTimeout` raised for load.

## Pricing in dev

- The seed (`api/prisma/seed/pricing.seed.ts`, design §8) publishes jih's Squash, Tenis (winter indoor, summer antuka with the Osvětlení surcharge, Kurt 5) and Nohejbal lists and sever's Tennis in EUR; `npm run seed` alone adds Padel and Badminton through `seedCoveredSportsPricing`; each centre's default group is found by `joinRule = automatic`, never by id.
- Rows a QE spec creates carry the "QE " prefix (`QE_PREFIX`); price-list specs write only on Beach volejbal, which has no seeded list, so a lifecycle spec collides with any non-QE Beach volejbal list covering today. Bookings open 14 days ahead.
- Winter: "Zima antuka 2026/27" (400 Kč, 7:00–21:00) prices Tenis Kurt 1 and 2 only through `seedCoveredSportsPricing`, so api specs see none, and 21:00–22:00 stays the one reachable "Bez ceny". Beach is unpriced May to September, indoor Kurt 3 and 4 from May to September 2027.
- A list someone published over a seeded Squash, Tenis or Nohejbal list is archived by the next re-seed (`archiveOverlapping`), so the re-seed no longer fails with 23P01.

## Customers and reception in dev

- Search runs as the role `bts_customer_search` (NOLOGIN BYPASSRLS), provisioned outside migrations (ADR-0010, ADR-0059). On a cluster older than the card, create it once as the cluster owner: `CREATE ROLE bts_customer_search NOLOGIN BYPASSRLS; GRANT bts_customer_search TO bookthesport;`. The same for `bts_customer_erasure` (ADR-0087): `CREATE ROLE bts_customer_erasure NOLOGIN BYPASSRLS; GRANT bts_customer_erasure TO bookthesport;`; its migration's preflight refuses a cluster without it.
- `bts_import` (ADR-0113): `docker/postgres/init/01-roles.sql` has it for a new volume. Every other cluster, the live copy and production too, runs this as the owner before `prisma migrate deploy` reaches `20261101110100_import_tables`, which refuses otherwise: `CREATE ROLE bts_import NOLOGIN NOBYPASSRLS; GRANT bts_app TO bts_import; GRANT bts_import TO bts_platform WITH INHERIT FALSE, SET TRUE;`. Env `IMPORT_STORE_DIR` and `IMPORT_TOMBSTONE_KEY` are required in stage and production; dev values are in `api/.example.env`.
- `npm run seed` after 12:00 gives the reception day's morning check-ins and no-show; before that those bookings show as paid or unpaid. The seeded live hold lasts 14 minutes, so reseed before checking it.
- QE walk-ins are merged into the sink profile "QE Odložený" (`sweepWalkIns` in `e2e/web/support/customers.ts`), so nothing is hard-deleted and later runs reuse it.
- **Leftovers:** `e2e/web/specs/accounts-sign-in.spec.ts` leaves "Petra Telefonní" account profiles sharing `+420 777 123 456` and `+420 603 111 222`. They inflate phone search and the duplicates banner, so don't assert on those counts. Leftover dev and test data may be deleted without asking (owner); `test-*` users and the seed stay. Keycloak also holds leftover `e2e-*` users.
- The main checkout's `api/.env` lacks keys that `api/.example.env` has (`SNAPSHOT_*`, `DOCUMENT_STORE_DIR`, `KEYCLOAK_PUBLIC_ORIGIN`, `MAP_TILE_*`, `RATE_LIMIT_PLATFORM_PER_MINUTE`), so the api won't boot from it. Copy them across, or copy them into a worktree's `.env`.
- `npm run seed` between 8:00 and 20:00 puts check-in's scenarios on the current day with check-in open. The seeded kiosk has no usable token, so pair your own. Its prices follow the live lists, so read amounts from the api.
- Further cron tasks: `booking-holds-expire`, `booking-complete`, `booking-reminders`, `notifications-send`, `student-status-expiry`, `customer-anonymise`, `account-erasure-finish`, `payments-work`, `comgate-ips-check`, `credit-expiry`, `products-work`. `cd api && npm run notifications:loop` (`-- --built` for `dist/cron`) runs what hosting's cron will, on Mailpit only: holds 60 s, reminders 30 s, complete 5 min, student daily, send 30 s, `products-work` 5 min, and `payments-work` 60 s when `COMGATE_API_URL` is the local simulator. Seed first, then loop. `customer-anonymise`, `account-erasure-finish` and `credit-expiry` stay out of it and off the shared database: an erasure is final and an expiry moves money.
- A row of a kind with no source still ends `failed` / `no_source`, and that is final. Don't write outbox rows by hand on the shared database.
- Specs on the shared stack: check-in and customer-data specs need `E2E_PG_DATABASE` pointing at a throwaway database; `E2E_API_LOG` for the log checks; `E2E_REAUTH_WAIT=1` for the real 15 minutes; `E2E_CLOCK_SHIFT_MS` is optional (`e2e/scripts/shifted-clock.ts`, `e2e/web/support/check-in.ts`).
- `CustomerErasure` entries outlive a reseed, so a restore on that database erases the same seeded people again.
- `SMTP_*` and `MAIL_FROM_ADDRESS` configure mail; Mailpit is `http://127.0.0.1:8025` (SMTP 1025). The shared Keycloak mounts its theme from the main checkout, so a theme change needs that folder synced first; a realm setting goes through the admin api, not a re-import, which would drop runtime-added centre hosts.
- A commit adding an api dependency breaks every worktree that junctions the main checkout's `node_modules`, until it's installed there (`npm install --ignore-scripts` in `api/`). A new required api field breaks typed web fixtures the same way; fix them in the same batch.
- A full `node scripts/verify.mjs` from a worktree needs `npx prisma generate` in `api/` first, as well as a `node_modules` junction per workspace.

## Test stacks

`e2e/README.md` is the reference. `node scripts/test-stack.mjs template | up <n> [--preview] | down <n> | status | unlink`, `node scripts/e2e-affected.mjs [--base origin/main] [--run]`, `node scripts/e2e-parallel.mjs --shards 4 [--preview]`.

- State is under `~/.bts-test-stack/`. A stack `n` (1–199) has the database `bts_stack_<n>`, copied from a seeded template (`bts_template_<hash>`), api `127.0.0.1:<8300+n>` and web `127.77.0.<n>:5173`; source `~/.bts-test-stack/stacks/<n>/env.sh` (PowerShell: `env.ps1`).
- `E2E_API_ENV_FILE` and `DOTENV_CONFIG_PATH` send a spec's seed and cron runs to the stack, so sourcing `env.sh` also points `npm run seed` in that shell at it.
- Run `test-stack.mjs unlink` before `git worktree remove`. There is no `link` command: `prepare` and `up` link `node_modules`. A stale main lockfile means `npm ci` in the worktree's own `api/`; a long worktree path on Windows needs `rd /s /q` to remove.
- A selection is a task's check; the full run is per batch (ADR-0121). `--preview` is faster but not equal to dev: `customer-search.spec.ts:71` fails there.
- When numbers 41–44 are taken, `e2e-parallel.mjs` takes `--first-n <n>`.
- `e2e-parallel.mjs` loses a shard if its stack fails to start: the summary says `did not run`, and those specs have no result. Read the summary before counting a run as whole.
- Overlapping full runs have failed with ENOBUFS; run one at a time.
- `test-stack.mjs` links `node_modules` for `api`, `web` and `e2e`, and for `mobile` when the checkout has `mobile/package.json`.
- Playwright defaults (`e2e/playwright.config.ts`): `navigationTimeout` 45 s and `actionTimeout` 30 s, so a stall fails at its step; a spec that needs longer passes its own timeout to that step.
- A stack's api runs from `dist/main.js`, but an api started in watch mode (`npm run start:dev`) restarts when the worktree's `api/src` changes: don't edit `api/` while specs run against such an api.

## Payments in dev

- `cd api && npm run fake:comgate` runs the simulator of Comgate's documented API (`api/test/mocks/fake-comgate/`; ADR-0098). `.example.env` points `COMGATE_API_URL` at it and `COMGATE_NOTIFY_IPS` at loopback. **An api on an older `.env` calls the real Comgate:** set both. Parallel runs set `FAKE_COMGATE_PORT` and `FAKE_COMGATE_NOTIFY_URL`.
- Its control routes: `POST /__control/next-push?drop|times|delayMs|format`, `notify/:transId`, `next-refund?mode=unknown|1402`, `next-create?mode=500`, `pay/:transId`, `expire/:transId`, `accounts`, `reset`; `GET /__control/payments`.
- `PAYMENT_SECRET_KEYS`, `PAYMENT_SECRET_KEY_ID`, `PAYMENT_EGRESS_IPS` default to dev placeholders; stage and production refuse those. So does `VOUCHER_CODE_PEPPER` (ADR-0155); the seed hashes its voucher code with the dev value, so a stack with another pepper won't find `TEST-2026-DEV0-1000`. `PAYMENTS_LIVE_ALLOWED` stays false until XC-23's review (ADR-0097).
- `payments-work` and anything taking money through the fake run on a throwaway database: the workers walk every centre, and another agent's payment would be polled against the wrong fake. There: `node dist/cron/payments-work.js`. It renders `RENDER_BATCH` (100) documents per run, oldest first, so a fresh seed needs two runs for all 118; a download renders its own at once (ADR-0128).
- `api/scripts/pdf-fonts.py` builds the PDF fonts. `comgate-ips-check` logs `COMGATE_NOTIFY_IPS_CHANGED` on a stack unless the env matches the fake's loopback list.
- `npm run seed` ends with `seedCredit`: jih's rules (presets 500, 1 000, 2 000, 5 000 Kč, custom 100–20 000 Kč, expiry 12 months, payout off), sever's presets 10, 20, 50 EUR at the desk only; fixed ids `CREDIT_IDS` in `api/prisma/seed/people.ids.ts`. A reseed rewrites the credit of `test-customer`, Eva Svobodová, `test-customer-debt`, Filip Novotný and the five `CREDIT_IDS` desk people. `credit-expiry` moves money: on a throwaway database only, `node -r dotenv/config dist/cron/credit-expiry.js`; a fresh seed gives one warning and one expiry.
- Products seed (`api/prisma/seed/products.seed.ts`): every reseed starts with `clearProductHoldings`, taking back every pass, membership, voucher and code attempt at a seeded centre, including what a person bought, and cancelling a person's booking that stands on one. Dev-only codes: voucher `TEST-2026-DEV0-1000`, discounts `LETO-4FX9M2KQ7T3H`, `JARO20-7KQ4M2XP9T3H`. `products-work` on a fresh seed writes one `membership_expiry`: throwaway database only. A reseed adds 6 `booking_reminder` rows.

## Long data jobs and the import

- `DATA_JOB_STEP_TIMEOUT_MS` and `DATA_JOB_STATEMENT_TIMEOUT` bound each step of a data job (`api/src/platform/snapshots/data-job.runner.ts`, values in `api/.example.env`). The import's role and env are under "Customers and reception in dev"; the operator's steps are in `docs/import/runbook.md`.
