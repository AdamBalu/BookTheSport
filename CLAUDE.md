# BookTheSport

- PROJECT_NAME: BookTheSport
- PROJECT_DESCRIPTION: Multi-tenant SaaS booking and management system for sports and leisure centres (courts, fitness, wellness, kids’ clubs, camps): online booking, online payments, passes and credit, QR check-in at reception, each centre in its own look. Version 1 targets centres that need no hardware.
- PROTOTYPES: none
- VISUAL_FIDELITY: strict
- LEGACY_REPO: none

Monorepo: `api/` (backend) + `web/` (frontend) + `e2e/` (end-to-end specs), plus `mobile/` when the product has a mobile app. The `agent-stack` plugin's agents and skills drive development — see the feature lifecycle in the marketplace repo's `docs/agent-stack.md`.

## Project inputs

- `docs/materials/` — client materials of any kind: raw requirements, a finished specification, an analysis of the previous application. `/generate-spec-from-materials` classifies them and records the classification in the spec's `## Sources` section.
- `PROTOTYPES` — `docs/prototypes/` when design prototypes (typically Claude Design HTML exports) were supplied, else `none`. Prototype files are never modified; `/import-prototypes` writes only `docs/prototypes/manifest.md` (the single index of the canonical visual) and `docs/prototypes/tokens.md`. **Resolve `screen-<name>`: if `docs/prototypes/manifest.md` exists, look the id up there and open the location in its "How to open" column; otherwise open `docs/html/files/mockups.html#screen-<name>`.**
- `VISUAL_FIDELITY` — `strict` | `guided`; governs how closely implemented screens follow the canonical visual (prototypes when present, else the generated mockups). A missing line means `strict`. A feature card's `**Fidelity:**` field overrides it (`inherit` = use this value). See "FE visual fidelity".
- `LEGACY_REPO` — GitHub URL of the application being rewritten, else `none`. When set, a shallow clone lives in `.legacy/` (gitignored, read-only, refreshed with `git -C .legacy pull --ff-only`). See "Legacy reference doctrine".
- `docs/erd.md` — the data model (Mermaid ER diagram), designed once by `/generate-erd` before the first implementation task and kept in sync with `api/prisma/schema.prisma` by every schema-changing task. See "Data model doctrine".

## Stack

The workspaces default to the **default stacks**:

- `api/`: NestJS 11 + Prisma + PostgreSQL, Keycloak (OIDC) auth, class-validator boundaries, Joi-validated config, Jest e2e-only testing on in-memory PGlite (no Docker) + MSW. Decisions: marketplace `docs/backend-stack.md`; blueprints: the plugin's `references/backend-reference-implementation.md`.
- `web/`: React 19 + Vite SPA, MUI themed from the mockup tokens, TanStack Query + Zustand, react-hook-form + zod, Keycloak via react-oidc-context, i18next, Vitest + RTL + MSW component tests. Decisions: marketplace `docs/frontend-stack.md`; blueprints: `references/frontend-reference-implementation.md`.
- `mobile/` (when present): React Native + Expo (expo-router), React Native Paper themed from the mockup tokens, TanStack Query (offline-first, persisted cache) + mutation outbox, Keycloak via expo-auth-session PKCE (tokens in SecureStore; platform-gated in-memory fallback on RN Web only), jest-expo + RNTL + MSW component tests, Maestro e2e, EAS build/distribution. Decisions: marketplace `docs/mobile-stack.md`; blueprints: `references/mobile-reference-implementation.md`.

**The stack-lock ADR in `.wiki/decisions.md` is authoritative** — where it confirms the defaults, follow the defaults; where it deviates, the ADR wins.

## Commands

Backend — run in `api/` (npm):

```bash
npm run start:dev          # run the api (watch mode)
npm run lint:check         # ESLint (or `npm run lint` to auto-fix)
npm run ts:check           # typecheck incl. tests
npm run test:e2e           # Jest e2e suites (in-memory PGlite, no Docker, + MSW)
npm run verify             # the full gate: ts:check, lint:check, knip, jscpd, depcruise, test:e2e — same command as CI
npm run migrations-generate --name=X   # generate migration only (prisma migrate dev --create-only); on Windows PowerShell: npx prisma migrate dev --create-only --name X
npm run migrations:run     # apply migrations (prisma migrate deploy) — roll-forward only, no migrations:revert
```

Frontend — run in `web/` (npm):

```bash
npm run dev                # Vite dev server
npm run lint:check         # ESLint (or `npm run lint` to auto-fix)
npm run ts:check           # typecheck (tsc -b)
npm run test               # Vitest component tests (RTL + MSW)
npm run build              # production build
npm run generate-api       # regenerate the API layer from the api OpenAPI spec (Orval: client, hooks, zod, MSW mocks)
npm run verify             # the full gate: generate-api, ts:check, lint:check, knip, jscpd, depcruise, test, build — same command as CI
```

Mobile (when present) — run in `mobile/` (npm):

```bash
npm run start              # Expo dev server
npm run web                # RN Web — the agent verification surface
npm run lint:check         # ESLint (or `npm run lint` to auto-fix)
npm run ts:check           # typecheck (tsc --noEmit)
npm run test               # jest-expo component tests (RNTL + MSW)
npm run generate-api       # regenerate the API layer from the api OpenAPI spec (Orval: client, hooks, zod, MSW mocks)
npm run verify             # the full gate: generate-api, ts:check, lint:check, knip, jscpd, depcruise, test — same command as CI
npm run build:preview      # EAS preview build (CI/main use)
```

Mobile agents have **no simulator** — verification is tests + RN Web via `agent-browser`; device-only aspects are an explicit handoff on the EAS preview build (see the QA doctrine).

Whole repo — run in the repo root: `node scripts/verify.mjs` runs the jscpd ratchet check and every workspace's `verify`. This is the CI gate, verbatim; CI additionally runs the api's `openapi:dump` followed by `git diff --exit-code openapi.json` as a job of its own, so a stale committed spec fails before any web or mobile job. See "Static analysis doctrine".

Local dev stack (PostgreSQL + Keycloak with the project realm + `test-*` users): `docker compose up -d` in the repo root. Test-user convention: password = username. Concrete ports and project specifics: `.wiki/dev-environment.md`.

## Wiki protocol

`.wiki/` is the project's persistent agent memory: `INDEX.md` (entry point + feature statuses), `features/<slug>.md` (cards), `decisions.md` (ADRs, **append-only** — never edit an existing ADR; supersede by ID reference), `patterns.md`, `glossary.md`, `open-questions.md`, `dev-environment.md`, `patches.md` (the `/patch` ledger — the one file `/patch` appends to directly).

- **`/wiki-sync` is the only writer.** Agents and subagents never edit `.wiki/` directly — they surface ADR drafts, card updates, and open questions in their reports; the main thread lands them via `/wiki-sync` at session end.
- **Card shape (no-git-mirror rule, ~80-line soft ceiling):** a feature card carries status + spec refs + mockup anchors + LOCKED-plan-doc link + non-derivable "why" + binding invariants only. Never commit-hash ledgers, file-by-file shipped lists, or per-task narration — git already records those.
- **Everything cited must resolve:** every repo path, ADR id, open-question id, mockup anchor, and load-bearing symbol referenced from `.wiki/` must exist — the `/wiki-sync` staleness gate rejects drafts that don't.
- **Running implementation notes:** during a feature run, implementers append Design-decisions / Deviations / Tradeoffs / Open-questions to the LOCKED plan doc's `## Implementation notes (running)` section **as they work** (never reconstructed at the end). `/wiki-sync` distills that section into the canonical `.wiki/` homes.

## QA / E2E verification doctrine

1. **Real stack first.** Before any verification: dev stack up (PostgreSQL + Keycloak realm + `test-*` users), migrations applied, api (and web where relevant) running.
2. **Real data.** Verification runs against the idempotent, mockup-shaped seed — never an empty DB, never mock-only data.
3. **Real identity.** Flows are exercised as the relevant `test-*` Keycloak user with the configured roles (password = username) — real login, real tokens, no auth bypass.
4. **Codified regressions.** Every QE-verified flow ends as a committed regression spec (Playwright in `e2e/web/specs/` for web; Maestro flows in `e2e/mobile/flows/` for mobile — authored and committed even when no device host is available to run them), authored by `quality-engineer` itself. Manually eyeballed ≠ done.
5. **Real-runtime acceptance (per task, binding).** A task is NOT done until its actual user-facing flow was exercised on the real running app and the evidence is cited in the task report: api = authenticated request against the running api as a `test-*` user (exact `curl` + response); web = `agent-browser` flow through real login against the running api + seeded DB; mobile = the RN-Web `agent-browser` pass against the real api + seeded DB, plus the explicit device-verification handoff (EAS preview build link + list of native-only aspects awaiting device/QE verification — mobile agents have no simulator and never claim device verification they did not perform). Green tests (e2e on in-memory PGlite, no Docker, + MSW) are necessary but NOT sufficient. If the runtime is provably unavailable, the report states it explicitly with the deterministic proof used instead — never a silent skip.

## FE visual fidelity

Every implemented screen is verified against its **canonical visual** — the prototype screen resolved through `docs/prototypes/manifest.md` when it exists, otherwise the generated `docs/html/files/mockups.html` section — with this 8-item checklist:

1. **Composition** — layout structure matches the mockup.
2. **Full-bleed layout** — full-width/full-height regions the mockup has are not boxed in.
3. **Spacing** — paddings/gaps match the mockup rhythm.
4. **Color** — palette via design tokens (no raw `#hex`/px in components), including semantic colors (success/warn/error). On web the MUI theme runs with `cssVariables: true`, so token-styled elements resolve to `--mui-*` custom properties in the DOM — assert that rather than eyeballing the color. On mobile (Paper) there are no CSS variables — assert the rendered value traces to the theme bridged from `tokens.ts`, never a component-local literal.
5. **Typography** — family, sizes, weights per mockup.
6. **Element states** — hover/disabled/empty/loading states, including animated states rendered animated (not statically).
7. **Copy via `t('key')`** — no hardcoded user-visible strings.
8. **Touch targets ≥ 44px** for interactive elements.

### Fidelity mode

The effective mode is the feature card's `**Fidelity:**` value, or the project's `VISUAL_FIDELITY` when the card says `inherit` (or has no field). A missing `VISUAL_FIDELITY` line means `strict`. `team-lead` states the effective mode in every dispatch.

| Checklist item | `strict` | `guided` |
|---|---|---|
| 1 Composition, 2 Full-bleed, 3 Spacing | Match the canonical visual; blocking | Consistent with the already-implemented screens of the app; the canonical visual is a recommendation |
| 4 Color, 5 Typography | Tokens of the canonical visual; blocking | Project tokens (`tokens.ts`); blocking — no second design system may appear |
| 6 Element states, 7 `t()` copy, 8 Touch targets | Blocking | Blocking |
| Deviation from the canonical visual | Not allowed without a brainstorming decision recorded in the running implementation notes | Allowed; each deviation is one line in the LOCKED plan's `## Implementation notes (running)` |
| Screen with no prototype and no generated mockup | Not allowed — run `/generate-mockups` first | Allowed; follow the closest implemented screen as the reference and note it |

Under `strict`, when a prototype and a generated mockup overlap for the same screen, the prototype wins.

## Legacy reference doctrine

Applies when `LEGACY_REPO` is not `none`.

1. `.legacy/` is a source of **understanding**, never a source of code. No copying, no porting file by file, no imports, no "inspiration" for module layout. The default stacks and the reference implementations decide the new structure.
2. Only `legacy-analyst` reads `.legacy/`. Implementers (`api-dev`, `web-dev`, `mobile-dev`), reviewers and QE never open it and never receive its content — they receive the analyst's prose via the dispatch.
3. A discrepancy between legacy behaviour and the spec is an open question, never a silent adoption of the legacy behaviour.
4. Every legacy-derived statement carries the `Legacy:` prefix and, in ADRs, the snapshot hash from the analyst's report (`Legacy snapshot: <hash> (<date>)`).

## Data model doctrine

`docs/erd.md` is the project's data model: a Mermaid `erDiagram` plus an `Entities` table and an `Enums` list, created by `/generate-erd` and maintained by every task that changes the schema.

1. **One model, two forms.** `docs/erd.md` is the single human-readable data model; `api/prisma/schema.prisma` is its implementation. They agree at every commit: every Prisma domain model (every `model` block except those carrying the scaffold's sample-module marker `/// agent-stack:sample-module (deletable)` on the line above `model`) is an ERD entity, every relation appears with its cardinality, every Prisma enum is listed; an ERD entity not yet in the schema is an approved item awaiting implementation, removed only by the task that drops the model or whose design supersedes the pending entity (with the reason in `## Design choices`).
2. **Same commit.** A task that changes `prisma/schema.prisma` updates `docs/erd.md` in the same commit (diagram, `Entities` table, `Enums`, `Last updated`). A schema change without the ERD change is not done.
3. **Approved once, never re-asked.** The ERD header carries `Approved: <YYYY-MM-DD> (initial data model, /generate-erd)` — approved once by the user, only for a new application or a rewrite — or `Baseline: derived from the existing schema on <YYYY-MM-DD> (no approval required)` — an existing project. Later changes (features, change requests, refactors) never ask the user to re-approve. A design that departs from the approved model records why in the LOCKED plan's `## Implementation notes (running)` (an ADR when it is structural), never in a prompt. A header reading `Draft — not yet approved` blocks `/team-lead` until `/generate-erd` completes the one pending approval.
4. **Scope and shape.** Entities are Prisma model names, tables their `@@map`; attributes list the PK, every FK, unique business keys, enum-typed and money fields; the audit block (`createdAt`/`updatedAt`/`deletedAt`, `updatedBy`) is omitted from every entity by convention; SECONDARY-client and external-system tables are not ERD entities.

## Git commit convention

Commit headers follow [Conventional Commits](https://www.conventionalcommits.org/); the `commit-msg` hook in `.githooks/` enforces the structural parts — type, scope casing, and that a subject is present:

```
<type>[(scope)][!]: <subject>
```

- **Types:** `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`. **Enforced by the hook.**
- **Scope** (optional, lowercase): the area touched — `api`, `web`, `e2e`, `wiki`, `ci`. **Lowercase enforced by the hook.**
- **Subject:** imperative mood, lowercase, non-empty, no trailing period. `feat(api): add user export` — not `feat(api): Added user export.` The hook only checks the subject is non-empty and has no trailing period; imperative mood and lowercase are convention the hook does not police — follow them anyway.
- `!` before the colon marks a breaking change.
- **Body** (optional, after a blank line) explains **why**; the diff already says what.
- **Never `--no-verify`.** If the hook rejects a message, fix the message.

Merge, revert and `fixup!`/`squash!`/`amend!` headers are exempt. The hooks (`commit-msg` here, `pre-commit` under "Static analysis doctrine") activate themselves — `npm install` in `api/`, `web/` or `mobile/`, or opening Claude Code in the repo, runs `scripts/enable-git-hooks.mjs`, which sets the *local* `core.hooksPath` (a global `core.hooksPath` is not detected and gets overridden for this repo). To enable it by hand: `git config --local core.hooksPath .githooks`.

## Static analysis doctrine

The gate is blocking from the first commit. There is no measuring phase, no warning level, no backlog.

1. **One gate, everywhere.** Every workspace (`api/`, `web/`, `mobile/`, and `e2e/` once it carries a `package.json`) has the same scripts: `ts:check`, `lint:check`, `knip`, `jscpd`, `depcruise`, its test script, and `verify` that runs them all. `node scripts/verify.mjs` in the repo root runs the jscpd ratchet check and every workspace's `verify`. **The same command is the local gate and the CI gate.** CI runs one job per tool per workspace, every job blocking — no `|| true`, no `continue-on-error`, no `--max-warnings` — with stdout and stderr uploaded as an artifact even when the job fails.
2. **Every rule is an error.** No `warn` severity anywhere in a lint config. A tool that reports anything exits non-zero.
3. **Findings are fixed in code, never in config.** A new `eslint-disable`, `@ts-expect-error`, knip `ignore*` entry, jscpd `ignore` glob or dependency-cruiser exception carries a one-line reason on the same line (or the rule's `comment`), and is never added to make a task pass. Downgrading a rule, removing one, or widening an ignore is an ADR, not a task detail.
4. **jscpd is a ratchet.** `threshold` in `.jscpd.json` only ever goes down; `scripts/check-jscpd-config.mjs` fails when it rises against the base branch (CI fetches the base ref for it) or when a frozen detection option (`minTokens`, `minLines`, `mode`, `format`, `ignore`, `gitignore`) differs from the canonical values in that script. Changing a frozen option is an ADR plus an edit of the script's canonical values in the same commit.
5. **Zero backlog.** knip reports nothing; a scaffold or a retrofit is done only when `verify` is green.
6. **Pre-commit hook.** `.githooks/pre-commit` runs `ts:check` for every workspace with staged files and ESLint over that workspace's staged files. Never `--no-verify`; fix the finding. Whole-workspace lint, knip, jscpd and dependency-cruiser run in `verify` and CI.
7. **Module boundaries are dependency-cruiser rules.** The scaffold ships the generic rules (`not-to-unresolvable`, `no-circular`, `no-orphans`, `not-to-spec`, `no-cross-workspace-source-imports`). Every architectural boundary decided in the stack-lock ADR or `docs/ARCHITECTURE.md` is added by `software-architect` as a named `forbidden` rule in `.dependency-cruiser.cjs` in the same change. A boundary without its rule is not decided.
