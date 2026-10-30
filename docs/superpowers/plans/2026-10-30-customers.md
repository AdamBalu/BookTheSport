# Customer Search and Card Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Reception finds any customer within 300 ms, opens one card with everything it checks and acts on it: grant memberships, block, edit contact, notes. An admin lists customers and merges duplicates, and platform support gets time-boxed read-only access by approval.

**Architecture:** see the design. In short:
- Search runs through the tenant-scoped SECURITY DEFINER function `app_customer_search`, using folded trigram indexes.
- A new module, `src/customer-desk/`, holds the card, desk writes, merge and support.
- Booking data comes through the booking-owned `CustomerBookingsReader`.
- Merge follows the profile lock protocol and a fixed list of steps that later cards extend.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite (pg_trgm, unaccent, btree_gin), React 19, MUI 9, TanStack Query, Orval, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-30-customers-design.md`. It is binding and cited as §N. Its §12 is the task list (files, interfaces, tests and evidence for each task), and this plan does not repeat it. Spec IDs: CUS-1–CUS-7, XC-16, XC-20, NFR-1, AUTH-5, STU-1, PRC-3. Mockups: the anchors on `.wiki/features/customers.md`.

## Global Constraints

- **Fidelity and copy:**
  - Effective fidelity: strict. Gap drawings G-Q*, G-C*, G-L*, G-M1 and G-S* (§11.2) land before phase D. Each deviation D1–D9 (§11.1) is recorded by the web task that ships it.
  - All copy goes through `t()`, cs + en. Copy promises only what the system does. Open-ended lists use dropdowns.
- **Data and audit:**
  - Never edit an applied migration. `docs/erd.md` changes in the same commit as the schema.
  - Audit entries about customers hold ids, dates and field names, never personal values (ADR draft E).
  - Search text never goes in a URL: search and list are POST.
- **Gates (owner, 2026-10-30):**
  - Per task: `ts:check`, `lint:check`, `knip`, plus the touched tests.
  - At phase end: the full `node scripts/verify.mjs` and `npm run test:e2e:pg`.
  - Every task still needs the real-runtime evidence named in §12.
- **Parallel agents:**
  - Each agent works in its own worktree of origin/main and commits from it.
  - Advance main with `git update-ref refs/heads/main NEW OLD`, check `HEAD^ == OLD`, then push.
  - Never touch `git stash`. Never use ports 4173 or 8113–8115.
  - The Customer booking card is being built in parallel. This card's booking edits (`eligibility.service.ts`, the availability DTO enum, `customer-summary/`, the `booking-public-surface` rule) are additive and land only after booking's T2–T5 are on main.

## Owner questions (§14)

1. Only opening a card, and every support read, is logged as a personal-data view; searches and lists are not. Proceeding with the recommended **yes**; pending the owner.
2. A merge cannot be undone in the app. Proceeding with the recommended **accept for v1**; pending the owner.

## Phases

- **A:** T1.
- **B:** T2 ∥ T3 ∥ T4.
- **C:** T5 ∥ T6 ∥ T7.
- **D:** T8 ∥ T9 ∥ T11. Needs the gap drawings.
- **E:** T10.
- **F:** QE.

## Implementation notes (running)

### Design decisions

### Deviations

### Tradeoffs

### Open questions
