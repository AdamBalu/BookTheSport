# Playwright regression specs

The docker compose stack (PostgreSQL, Keycloak, Mailpit) must be up. Everything else comes from these commands, run from the repo root in Git Bash or PowerShell.

## The 5 commands

```bash
node scripts/test-stack.mjs template                  # the seeded template database (built once, seconds to copy)
node scripts/test-stack.mjs up 7 [--preview]          # database + api + Vite for number 7; prints what to source
node scripts/test-stack.mjs down 7                    # stops what `up 7` started and drops its database
node scripts/e2e-affected.mjs [--base origin/main] [--run]   # the specs this change affects
node scripts/e2e-parallel.mjs --shards 4              # the whole suite, one stack per shard; dev servers, or --preview for the production build
```

Also: `test-stack.mjs status` lists stacks and templates, and `test-stack.mjs unlink` removes a worktree's `node_modules` links. Run it before `git worktree remove`.

A usual task:

```bash
node scripts/test-stack.mjs up 7
source ~/.bts-test-stack/stacks/7/env.sh              # PowerShell: . ~/.bts-test-stack/stacks/7/env.ps1
node scripts/e2e-affected.mjs --run
node scripts/test-stack.mjs down 7
```

Pick a number from 1 to 199 that `status` does not show. `up` fails rather than share a number with another checkout.

## What a stack is

| Thing | Value |
|---|---|
| Database | `bts_stack_<n>`, copied from the template |
| api | `127.0.0.1:<8300+n>` |
| Comgate simulator | `127.0.0.1:<8600+n>`, its own for each stack, pushing to that stack's api; `COMGATE_API_URL` in `api.env` and `E2E_FAKE_COMGATE_URL` point at it, and its `/__control/` plays the scenarios (`api/test/mocks/fake-comgate/server.ts`) |
| Web | `127.77.0.<n>:5173`. Keycloak allows only the ports 5173 and 4173, so each stack has its own loopback address, and the browser reaches it through `E2E_HOST_RESOLVER_RULES`. On macOS the address needs `sudo ifconfig lo0 alias 127.77.0.<n>` first |
| Files | `~/.bts-test-stack/stacks/<n>/`: `env.sh`, `env.ps1`, `env.json`, `api.env`, logs, document store, snapshots, Vite cache |
| Lifetime | A keeper process restarts a web server or api that disappears (5 times at most, listed in `stack.json` and the run's summary) and stops the stack after 180 minutes (`--ttl-min`, 0 = never) |

- `up` builds only what changed. The stamps are per checkout: Prisma client, `nest build`, `generate-api`, and `vite build` for `--preview`.
- `.example.env` of the checkout is the api's configuration, so a stale `api/.env` does not matter.
- `DOTENV_CONFIG_PATH` and `E2E_API_ENV_FILE` send a spec's own seed and cron runs to the stack, so sourcing `env.sh` also points `npm run seed` in that shell at the stack.
- Nothing is written into a shared `node_modules`: Vite's cache is per stack, its config loads through `--configLoader runner`, and the Prisma client goes to the checkout's `api/generated`.
- While a stack from a checkout is running, a source change plus another `up` from that checkout rebuilds `api/dist` under it. Bring it down first.

## The template

`bts_template_<hash>` is keyed on the migrations, the seed files, the schema and the centre's calendar day, because the seed writes dates relative to today. Only the first caller builds it, about 25 s. Others wait on a PostgreSQL advisory lock, and the final name appears only by renaming a finished database. Templates from an earlier day, and all but the newest 4, are dropped after each build.

## The map

`e2e/spec-map.json` is the reviewable source for `e2e-affected`:

- `specs`: spec to source paths. A changed spec always selects itself.
- `foundations`: auth, theme, layout, api client, seed and so on. A change selects `smoke`.
- `ignored`: selects nothing.
- Anything else selects `smoke` and prints a warning: add the line to the map.

`npm run spec-map` (in e2e's `verify`) fails when a spec is not listed or a mapped path no longer exists.

A new spec needs a line under `specs`. A selection is a task's check, not a replacement for the full run per batch.

## What shards share, and what each does about it

| Shared | Decision |
|---|---|
| Database, api, web, document store | One per shard, nothing shared |
| Keycloak sign-ins of `test-*` users | Overlapping attempts of one account within about 150 ms get 401, then the quick-login lock (measured on the dev realm). `web/support/keycloak-turn.ts` gives each attempt a turn from a file per user, at least 2 s after another process's, and `signInThroughKeycloak` sends a refused `test-*` password again after the 5 s lock. Attempts within one worker stay as they were |
| OTP codes | Reusable on this realm (`otpPolicyCodeReusable`), so only the overlap above matters |
| `qe-nt-*` accounts | `deleteCustomers` sweeps every one after each file, so `notifications-*` specs stay in one shard |
| `qe-gdpr-*` accounts | Only `customer-data.spec.ts` makes and sweeps them, so nothing else is affected |
| Other made-up accounts | Time and random in the address, so they never collide |
| Mailpit | One, shared. Specs search by an address the run made up; `notifications-*` also count mail per address, and they share a shard |
| Keycloak client redirect URIs | Creating a centre rewrites them read-modify-write, so `platform-centres` and `platform-snapshots` stay in one shard |
| Centre lookup by host | Each shard's browser resolves `*.localhost` to its own address, so the same host name reaches its own api |
| `E2E_CLOCK_SHIFT_MS` | Left unset: check-in specs move the bookings to the api's clock (`arrange`). Set it per stack only by hand |
| Serial order | Playwright runs a file on one worker; `accounts-sign-in` keeps its `describe.configure` |
| Never done | Resetting the OTP of, or deleting, a `test-*` user |

The sameShard groups are in `spec-map.json`. To keep balance current, run `--record-durations` on a full pass and commit `e2e/spec-durations.json`.

## Reports

`e2e-parallel` writes `summary.txt`, `merged.json`, `shard-<i>.log`, `shard-<i>.json` and `shard-<i>-results/` (traces) to `~/.bts-test-stack/runs/<time>/`, or `--report-dir`. It exits 0 only if every test passed. It refuses to start when less than 1.5 GB of memory per shard is available, unless `--force` is passed. Stacks come down on failure and on Ctrl+C; after a hard kill, their time to live stops them.

`--preview` is faster but not equal to dev: it builds with `VITE_TEST_GUIDE=true` like the live copy, and `customer-search.spec.ts:71` measures the page before it settles and fails there. Single-worker baselines and the default run use dev.

A dev run that includes `reception-calendar.spec.ts` ends with one more stack, on a production build, for its first paint budget (under 1 s, NFR-2): that test skips on a dev server, by the owner's decision.
