# Resources and Opening Hours Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A centre admin configures sports, courts, add-ons, weekly opening hours, exceptions and court closures. Later cards get one availability resolver, and the public home shows the centre's opening hours.

**Architecture:** The new `src/catalogue` module holds activities, resources and add-ons, plus opening-hours schedule versions, exceptions and closures with exact instants. A pure availability resolver is exposed to staff and to later cards. Closure writes call a `CLOSURE_IMPACT` port, which customer-booking rebinds. Local time is converted only in `local-time.ts`, using `@date-fns/tz`.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite, React 19 + MUI 9 + TanStack Query + Orval, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-30-resources-opening-hours-design.md` (binding; this plan cites it as §N). Spec IDs: RES-1–RES-5, RES-7, RES-8; the admin half of BKG-14; XC-26; XC-27. Mockups: `docs/html/files/mockups.html#screen-admin-resources`, `#screen-admin-opening-hours` and `#screen-public-home` (hours card).

## Global Constraints

- **Effective fidelity: strict.**
  - Gap drawings G1–G9 (§8.2) are drawn into the mockups before T5 and T6.
  - Deviations D1–D7 (§8.1) are recorded in the running notes by the web task that ships them.
- **Access:**
  - catalogue reads need `Access.staff('reception')`; writes need `centre_admin`;
  - `GET /opening-hours/public` is public and centre-scoped;
  - the security plan is §10.1.
- **Data rules:**
  - activities, resources and add-ons are archived, never deleted;
  - past schedule versions, exceptions and closures are immutable;
  - every mutation writes exactly one audit entry, none for a no-op.
- **Time:**
  - times of day are minutes 0–1440, seasons are MMDD;
  - only `src/catalogue/availability/local-time.ts` converts local time to instants; the web never converts.
- **Error codes:** all 15 from §4 are added in T1.
- **Copy:** all through `t()`, in cs and en. Copy promises only what the system does: the closure flag and e-mail are "pending customer-booking", never claimed.
- **Reserved ports:** 4173 and 8113 belong to the owner's live copy. Never bind them, never kill those processes.
- **Multi-agent commit rule** (binding):
  - build a private index from the current HEAD;
  - stage only your own paths; for a shared file, stage HEAD plus your hunk only;
  - check that `git diff --cached --name-only HEAD` lists only them, and that HEAD has not moved;
  - never `--no-verify`, never `git add -A`.
  - Do not commit `api/openapi.json`; the orchestrator regenerates it after phase B.
- **Running notes:** every implementer appends to `## Implementation notes (running)` below as they work.

## Review Focus

1. **A closure that crosses midnight or the 2026-10-25 DST night.** Expected: stored as exact instants and listed in local time as entered. Test: T3 `resource-closures.e2e-spec.ts`.
2. **Changing next week's hours while today's version is in force.** Expected: an upcoming version, today unchanged, deletable. Test: T3 `opening-schedules.e2e-spec.ts`.
3. **The same court name on two sports, e.g. Squash "Kurt 4" and Tenis "Kurt 4".** Expected: allowed; a second Squash "kurt 4" gives 409. Test: T2 `resources.e2e-spec.ts`.
4. **A season that wraps the year (1. 10.–30. 4.).** Expected: in season in January, out of season in June. Test: T4 `availability.e2e-spec.ts`.
5. **Reception opening an admin screen URL directly.** Expected: the not-found / forbidden view, and every mutation 403. Tests: T5 and T6 component tests plus the §10.1 api matrix.

---

### Task T1 (api-dev): schema, migration, ERD, constraints, seed, foundations
Covers §3, §6, §9 and §10 T1. File list, acceptance and evidence are as in §10 T1. ERD delta: the §3 fragment, Entities rows, Enums, Choices 30–35 and `Last updated`; never line 3.

### Task T2 (api-dev; after T1): activities, resources, add-ons
Covers §4, §5 and §10 T2.

### Task T3 (api-dev; after T1): schedules, exceptions, closures
Covers §4, §5, §6 and §10 T3. The `CLOSURE_IMPACT` fake proves the call happens in the same transaction and that a rollback undoes the closure.

### Task T4 (api-dev; after T1): availability resolver and public hours
Covers §7 and §10 T4. The resolver is pure (depcruise `catalogue-resolver-pure`).

### Gap drawings G1–G9 (orchestrator, before phase C)
`screen-admin-resources` states for G1–G5 and `screen-admin-opening-hours` states for G6–G9, drawn into the mockup sources and assembled into `docs/html/files/mockups.html`.

### Task T5 (web-dev; after T2 and G1–G5): Sporty a kurty
Covers §8 `features/catalogue` and §10 T5. Records D1–D4 and D6.

### Task T6 (web-dev; after T3 and G6–G9): Otevírací doba
Covers §8 `features/opening-hours` and §10 T6. Records D5 and D6.

### Task T7 (web-dev; after T4): public home hours card
Covers §8 `screen-public-home` and §10 T7. Records D7.

### QE (phase end)
As in §10 QE. Preconditions:
- dev stack up, migrations and seed applied (jih catalogue per §9);
- api and web on ports that are not reserved.

## Phases

A: T1 ∥ gap drawings → B: T2 ∥ T3 ∥ T4 → orchestrator regenerates `openapi.json` → C: T5 ∥ T6 ∥ T7 → QE → `/wiki-sync`.

## Implementation notes (running)

### Design decisions

### Deviations
- The design is about 1.4× the length guideline (mostly the ERD delta and the DTO contract); the orchestrator accepted it.

### Tradeoffs

### Open questions
