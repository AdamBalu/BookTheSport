# BookTheSport api

NestJS 11 + Prisma + PostgreSQL. Commands, stack and doctrine: the repo's `CLAUDE.md`; ports, logins and test users:
`.wiki/dev-environment.md`.

## Tests

| Command | Database | In `verify` / CI |
|---|---|---|
| `npm run test:e2e` | in-memory PGlite, one per test app (no Docker) | yes |
| `npm run test:e2e:pg` | the dev compose PostgreSQL, a throwaway database per test app | no |

### Real-PostgreSQL smoke run (`npm run test:e2e:pg`)

PGlite is real Postgres, but one superuser session on another driver adapter: `@prisma/adapter-pg` reports a unique
violation (P2002) with only the index name and an exclusion violation as P2039, and no lock is ever contended. The smoke
run boots the same `createTestApp()` against the dev PostgreSQL to catch that class of difference.

- Needs the dev stack: `docker compose up -d` in the repo root. Without a reachable PostgreSQL it prints
  `SKIPPED test:e2e:pg: …` and exits 0. Missing cluster roles (`bts_app`, `bts_platform`, `bts_identity_writer`,
  `docker/postgres/init/01-roles.sql`) fail the run.
- Logins come from `api/.env` (else `api/.example.env`): `MIGRATION_DATABASE_URL` (owner), `DATABASE_URL` (`bts_app`),
  `PLATFORM_DATABASE_URL` (`bts_platform`), with the database name swapped.
- `test/config/pg-global-setup.ts` creates `bookthesport_smoke_<pid>` and runs `prisma migrate deploy` on it as the
  owner, like production (the grants come from the migrations). Every test app gets a copy
  (`CREATE DATABASE … TEMPLATE`, `test/pg-db.ts`); the app connects as `bts_app` and `bts_platform`, the specs seed and
  inspect through the owner (`ownerDb(app)`). `pg-global-teardown.ts` drops the template and its copies. The dev
  database `bookthesport` is never touched.
- The curated set is the `testRegex` list of `test/config/jest-e2e-pg.json`: existing suites for the unique-violation
  callers (centres, snapshots and restores, walk-ins, activities, add-ons, opening schedules), the exclusion-violation
  mappings (closures, exceptions), `catalogue-constraints` and `tenancy-invariants`, plus `test/pg/` (real logins, RLS
  without `SET ROLE`, two concurrent catalogue creates on the advisory lock, the session lock across connections), which
  the default config ignores.
- One suite: `npm run test:e2e:pg -- --testPathPatterns=real-postgres` (a bare path is swallowed by `--setupFiles`).
- A killed run leaves its `bookthesport_smoke_<pid>*` databases; drop them by hand as the owner.
