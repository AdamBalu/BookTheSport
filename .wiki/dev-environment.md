# Dev environment

Stack-up commands, ports and test identities for BookTheSport. Seeded by `/setup-project` from the scaffold reports (2026-10-29).

## Stack up

```bash
docker compose up -d                    # repo root: PostgreSQL + Keycloak (realm "bookthesport" imported on first start)
docker compose ps                       # wait for both "healthy"
cd api && cp .example.env .env          # once; placeholders only
npm install && npm run migrations:run   # runs as the owner via MIGRATION_DATABASE_URL
npm run seed                            # idempotent demo centres jih, sever, skript (dev/test/local only)
npm run start:dev                       # bind address is HOST in .env (ADR-0013)
cd web && npm run dev                   # Vite on :5173; open http://jih.localhost:5173 (sever, skript too)
cd mobile && npm run web                # RN Web on :8081
# realm re-import or new roles init script: docker compose down -v && docker compose up -d (wipes the dev DB)
cd e2e && npm run test:web              # Playwright regression specs against the running stack (1 worker; env E2E_WEB_PORT, E2E_BROWSER_CHANNEL, E2E_KEYCLOAK_URL, E2E_MAILPIT_URL)
```

## Ports

| Service | Port |
|---|---|
| PostgreSQL: db `bookthesport`; owner `bookthesport` (migrations, seed); runtime role `bts_app`; platform role `bts_platform` (BYPASSRLS); `bts_identity_writer` (NOLOGIN, owns `app_sync_user_account` — dropping it needs `REASSIGN OWNED` first); created by `docker/postgres/init/01-roles.sql` on a new volume (on an older volume: `CREATE ROLE bts_identity_writer NOLOGIN;`) | 5432 |
| Keycloak (admin console admin/admin, dev only) | 8180, health 9180 |
| api (`/health`, `/swagger`) | 8080 |
| web (Vite; `/api` proxied to `API_PROXY_TARGET`, default `http://localhost:8080`, Host kept) | 5173 |
| mobile (RN Web; the only port in the mobile client's redirect URIs) | 8081 |
| Mailpit (SMTP / UI) | 1025 / 8025 on 127.0.0.1 |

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
| test-sever-reception | staff | sever reception (subject …206) |

The booking seed's filler bookings belong to the desk profile Martin Krátký (jih, no account). Adding realm users without downtime: Keycloak admin API `partialImport` with users only and `ifResourceExists: SKIP`. The Keycloak container bind-mounts `keycloak/realm-export.json` and the theme from the main checkout; never recreate it from a worktree. A realm re-import drops runtime-added centre hosts; `web-hosts-ensure` restores them.

Dev token for curl (staff):

```bash
CODE=$(cd e2e && npm run -s totp -- test-reception)
curl -s -X POST http://localhost:8180/realms/bookthesport/protocol/openid-connect/token \
  -d grant_type=password -d client_id=bookthesport-web \
  -d username=test-reception -d password=test-reception -d totp=$CODE
```

Mail from Keycloak lands in Mailpit (http://127.0.0.1:8025). The api's admin client is `bookthesport-api-admin` (dev secret in `api/.example.env`). Two failed sign-ins within 100 ms lock an account for 5 s; ten failures lock it.

## Centres in dev

Seeded centres: `jih` (CZK, cs, custom domain `sportcentrum-jih.test`), `sever` (EUR, en), `skript` (name contains `<script>`, for XC-19). Web: `http://<slug>.localhost:5173`; bare `localhost` shows "Centre not found". api directly: `curl localhost:8080/c/jih/centre-context` (path prefix, dev only) or `-H 'Host: jih.localhost'`. api env keys: `HOST`, `CENTRE_BASE_DOMAINS`, `CENTRE_PATH_PREFIX_ENABLED`, `TRUST_PROXY`, `RATE_LIMIT_*` (see `api/.example.env`).

## Caveats

- Agents cannot stop processes (the permission classifier blocks it): start dev servers bounded, e.g. `timeout 900 node dist/main` or `timeout 900 npx vite`.
- agent-browser has hung after the Keycloak redirect; the built-in browser pane or Playwright (`E2E_BROWSER_CHANNEL=chrome`) are the fallbacks for real-login checks.
- Playwright's bundled Chromium is not installed: run `npm run test:web` with `E2E_BROWSER_CHANNEL=chrome`.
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
- Ports 4173 and 8113 run the owner's live copy: never bind them and never stop those processes.
- In a shared file, stage HEAD's version plus your own hunk (built as a blob), never the working copy: a whole-file stage once swept another agent's uncommitted hunk into a commit.
- Commits made from worktrees and moved onto `main` with `git update-ref` leave the main checkout's files stale; the permission classifier blocks an agent's `git checkout HEAD -- <path>` there, so ask the owner before restoring it.
- The main checkout's `api/.env` may lack newer keys (e.g. `SNAPSHOT_*`); in a worktree, copy the `.example.env` values into its own `.env`.

## Platform console in dev

- Open `http://platform.localhost:5173` (Keycloak also allows `:4173`) and sign in as `test-platform-admin` with its code.
- The api needs `PLATFORM_HOST`, `PLATFORM_DATABASE_URL` and the `SNAPSHOT_*` keys; copy them from `api/.example.env` into an existing `api/.env`, or the api does not boot. Stage and production refuse the placeholder key.
- Snapshots are written to `api/.data/snapshots` (`SNAPSHOT_STORE_DIR`), readable only with the key id they were made with.
- The seed has `zapad` suspended. Earlier runs left suspended test centres (`testovaci`, `ostrov`, `qe-*`).
- Cron tasks: `node dist/cron/<name>.js`; in dev `node -r ts-node/register -r dotenv/config src/cron/<name>.ts` (`staff-role-reconcile`, `web-hosts-ensure`).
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
- Curated suites are listed in `api/test/config/jest-e2e-pg.json`; pg-only cases live in `api/test/pg/`. A suite that maps a constraint violation belongs in the list (the adapter break was caught only by a suite that ran here). One suite: `npm run test:e2e:pg -- --testPathPatterns=<name>`.
- A killed run leaves `bookthesport_smoke_<pid>*` databases; drop them as the owner.

## api e2e memory

- The suites run `--runInBand`, one vm context per spec. Two leaks are fixed and must stay fixed: MSW frees but never closes HTTP parsers, so `api/test/config/msw.setup.ts` closes them (keep it while `@mswjs/interceptors` only calls `parser.free()`); the V8 compilation cache retains `eval` / `new Function` contexts, so `test:e2e` and `test:e2e:pg` run `node --no-compilation-cache`. A larger `--max-old-space-size` is not a fix, and `workerIdleMemoryLimit` has no effect under `--runInBand`.
- Check: run jest through `node --expose-gc … jest.js --logHeapUsage`; the heap stays flat at about 0.7–0.9 GB after about 10 suites.
- A spec that fires parallel supertest requests calls `app.listen(0, '127.0.0.1')` first, or supertest starts the server per request and piles up listeners.

## Pricing in dev

- The seed (`api/prisma/seed/pricing.seed.ts`, design §8) publishes jih's Squash, Tenis (winter indoor, summer antuka with the Osvětlení surcharge, Hřiště) and Nohejbal lists and sever's Tennis in EUR; each centre's default group is found by `joinRule = automatic`, never by id.
- Rows a QE spec creates carry the "QE " prefix (`QE_PREFIX`); price-list specs write only on Badminton, which has no seeded list, so the Badminton lifecycle spec collides with any non-QE Badminton list covering today.

## Customers and reception in dev

- Search runs as the role `bts_customer_search` (NOLOGIN BYPASSRLS), provisioned outside migrations (ADR-0010, ADR-0059). On a cluster older than the card, create it once as the cluster owner: `CREATE ROLE bts_customer_search NOLOGIN BYPASSRLS; GRANT bts_customer_search TO bookthesport;`.
- `npm run seed` after 12:00 gives the reception day's morning check-ins and no-show; before that those bookings show as paid or unpaid. The seeded live hold lasts 14 minutes, so reseed before checking it.
- QE walk-ins are merged into the sink profile "QE Odložený" (`sweepWalkIns` in `e2e/web/support/customers.ts`), so nothing is hard-deleted and later runs reuse it.
- **Leftovers:** `e2e/web/specs/accounts-sign-in.spec.ts` leaves "Petra Telefonní" account profiles sharing `+420 777 123 456` and `+420 603 111 222`. They inflate phone search and make the duplicates banner read about 259. Deleting them is waiting on the owner's decision; don't assert on those counts.
- The main checkout's `api/.env` lacks keys that `api/.example.env` has (`SNAPSHOT_*`, `DOCUMENT_STORE_DIR`, `KEYCLOAK_PUBLIC_ORIGIN`, `MAP_TILE_*`, `RATE_LIMIT_PLATFORM_PER_MINUTE`), so the api won't boot from it. Copy them across, or copy them into a worktree's `.env`.
- `npm run seed` between 8:00 and 20:00 puts check-in's scenarios on the current day with check-in open. The seeded kiosk has no usable token, so pair your own. Its prices follow the live lists, so read amounts from the api.
- Further cron tasks: `booking-complete`, `booking-reminders`, `notifications-send`, `student-status-expiry`. **Don't run `notifications-send` on the shared database or the live copy until the notifications card's mail sources land:** rows of a kind with no source end `failed` / `no_source`, and that is final.
- `SMTP_*` and `MAIL_FROM_ADDRESS` configure mail; Mailpit is `http://127.0.0.1:8025` (SMTP 1025). The shared Keycloak mounts its theme from the main checkout, so a theme change needs that folder synced first; a realm setting goes through the admin api, not a re-import, which would drop runtime-added centre hosts.
- A commit adding an api dependency breaks every worktree that junctions the main checkout's `node_modules`, until it's installed there (`npm install --ignore-scripts` in `api/`). A new required api field breaks typed web fixtures the same way; fix them in the same batch.
- A full `node scripts/verify.mjs` from a worktree needs `npx prisma generate` in `api/` first, as well as a `node_modules` junction per workspace.
