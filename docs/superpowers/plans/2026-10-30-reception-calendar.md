# Reception Calendar Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Reception sees a whole day of one sport on one screen, reads at a glance which bookings need them, books a walk-in in a few clicks, moves or cancels a booking with the price difference and the fee shown before acting, and sees online bookings arrive within 5 s.

**Architecture:** see the design. In short:
- Everything lives in the booking module, which already owns every booking write under XC-7:
  - `src/booking/calendar/` holds the reads, the change stamp and `BookingTouch`;
  - `src/booking/desk/` holds desk create, the panel, the hover summary, move, no-show and staff cancel.
- A move appends `reversal` lines and the next revision's lines (`OrderLine.revision`) and re-plans the one charge part in place. Money facts come only from `SETTLEMENT`.
- The web polls a change stamp every 4 s. The hover card and the panel are logged personal-data views.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite, Keycloak 26, React 19, MUI 9 (cssVariables), TanStack Query, Orval, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-30-reception-calendar-design.md`. It is binding and cited as §N.
- Its §12 is the task list (files, interfaces, tests and evidence per task). This plan does not repeat it; it adds only the decisions below.
- Spec IDs: CAL-1–CAL-7, BKG-8, BKG-9, BKG-13, BKG-17, RES-7, AUTH-5, XC-16, NFR-2, NFR-5.
- Mockups: the anchors on `.wiki/features/reception-calendar.md`, plus the gap drawings G-R1–G-R26 in `docs/html/files/mockups.html` (`data-gap`, drawn in 2810ea8).

## Global Constraints

- **Dependencies are on main.** Every file the design marks "(customers)" or "(booking T5)" exists on origin/main as of this plan: `cancellation-fee.ts`, `cancellation.service.ts`, `strikes.ts`, `profile-lock.ts`, `walk-in.service.ts`, `personal-data-access.service.ts`, `customer-bookings.reader.ts`, `cardActions.ts`, `CustomerSearchField.tsx`, `bookingFormat.ts`. Edit them additively and never redesign them.
- **Fidelity and copy:**
  - Effective fidelity: strict. Each deviation D1–D10 (§11.1), plus D11 below, is recorded by the web task that ships it.
  - All copy goes through `t()`, cs + en, and is **gender-neutral** (the system stores no gender; owner rule). Use noun forms: legend "Nedostavení" and "Na místě ✓", action "Označit nedostavení". Where a mockup shows a declined name ("Vyberte termín pro Evu Svobodovou"), use the name in the nominative after a separator: "Vyberte termín · Eva Svobodová". Each of these is a D11 line.
  - Copy promises only what v1 does: no payment recorded, no check-in, no e-mail sent, no credit (D1, D2, D6).
  - Open-ended lists use dropdowns; chips only for short fixed sets. No explainer cards and no KPI or stat tiles.
- **Data and audit:**
  - Never edit an applied migration. `docs/erd.md` changes in the same commit as the schema (T1; never its line 3).
  - No personal data in URLs, events, outbox payloads, stamps or logs.
  - The web never builds an instant: every `startsAt` it sends comes from a view's `grid`.
- **Gates (owner, 2026-10-30):**
  - Per task: `ts:check`, `lint:check`, `knip`, `depcruise` in the touched workspace, plus only the touched or added suites. Use `npm run test:e2e -- --testPathPatterns=<yours>`; pg-only specs use `npm run test:e2e:pg -- --testPathPatterns=<yours>`.
  - The full `node scripts/verify.mjs` and the full `npm run test:e2e:pg` run **once, at card end** (QE), not per phase. This overrides §12's "at each phase end".
  - Every task still needs the real-runtime evidence named in §12. Use `test-reception` with TOTP (and `test-centre-admin` / `test-reception-refund` where §12 names them) against the agent's own api and Vite on free ports, never 4173 or 8113–8115. If agent-browser hangs, use the Playwright fallback in `.wiki/dev-environment.md`.
  - Reviews never block the next task.
- **Parallel agents:**
  - **At most 2 tasks at once** (this overrides §12's 3).
  - Each agent works in its own worktree of origin/main, with `node_modules` junctioned. It removes the junctions before `git worktree remove`.
  - Commit from a private `GIT_INDEX_FILE`, then advance main with `git update-ref refs/heads/main NEW OLD` after checking `HEAD^ == OLD`, then push. A commit made with `commit-tree` skips the hooks, so run ts:check and lint first.
  - Never touch `git stash`. Never delete rows from the shared dev database; restore with `npm run seed`, which is idempotent (d1730fe).
  - Stop every api and Vite process before reporting.

## Owner questions (§15)

1. **No desk payment recording before Payments (P2).** Proceeding with the recommended **yes**; pending the owner.
2. **Row height.** Rows are 28 px with a mouse and 44 px on a touch screen (D8). Proceeding with the recommendation; pending the owner.

## Plan decisions (beyond the design)

- **P1 — Span covers what is shown.** `span` is the union of the resources' open ranges **and** the extent of the shown bookings, rounded out to whole half hours. This applies to §4.2 `ReceptionDayDto.span` and to the week. A day whose hours were shortened or closed after bookings were made would otherwise hide exactly the `outside_hours` bookings §2.6 flags. When nothing is open but such bookings exist, `state` stays `closed` and the grid still shows them. T2 tests it (Review Focus 1).
- **P2 — Phases for two parallel agents.** T5 adds its routes to T4's `reception-bookings.controller.ts`, so it runs after T4 as well as T3.
- **P3 — `/admin` redirect.** Since customers T8, `/admin` renders `StaffHomeView` inside the pathless staff shell. T8 here replaces that element with a redirect to `/calendar` (architect's call 14) and deletes `StaffHomeView` if nothing else uses it.

## Phases

- **A:** T1.
- **B1:** T2 ∥ T3.
- **B2:** T4 ∥ T7.
- **C:** T5 ∥ T6. T5 needs T3 and T4; T6 needs T4.
- **D:** T8 ∥ T9. T8 needs T2 and T4; T9 needs T3. The gap drawings are already done.
- **E:** T10. It needs T5, T6 and T8.
- **F:** QE, then `/wiki-sync`.

Dependency summary: T1 → {T2, T3, T4, T7}; T3 + T4 → T5; T4 → T6; T2 + T4 → T8; T3 → T9; T5 + T6 + T8 → T10; all → QE.

## Review Focus

1. **A day shortened or closed after bookings exist:** the `outside_hours` bookings must still be visible and cancellable free.
   - T2 test: create an exception that closes Squash on a day with a confirmed booking. The day answers `state closed`, the booking is present with `attention outside_hours`, and `span` covers it (P1).
   - T8 RTL test: a `closed` day with bookings renders the grid, not only the closed empty state.
2. **A live refetch while reception is mid-action:** a stamp change must not steal keyboard focus, close an open hover card or panel, or re-animate blocks.
   - T8 RTL test: with the focus on a cell and a hover card open, a stamp change refetches. The same cell keeps focus (roving tabindex keyed by resource + minute) and the card stays open, and only newly arrived block ids get the enter class.
3. **The panel is stale when an action is confirmed:** another tab or the customer changed the booking.
   - T10 RTL test: no-show, cancel and move answer 409 `BOOKING_CHANGED [version]`. The panel refetches, shows the short G-R23 note, keeps the dialog closed, and the next attempt sends the new version.
4. **The target is taken during move mode or a drag:** an online booking lands there first.
   - T10 RTL test: the move answers 409 `SLOT_TAKEN`. The block springs back, the error toast shows, the day refetches, and move mode stays on so another target can be picked.
5. **Walk-in input as typed at a desk:**
   - T9 RTL test 1: the phone typed in local form "777 123 456" still finds the match (the search parses it as +420), and "Vybrat" picks Petr Novák.
   - T9 RTL test 2: a picked profile merged meanwhile (409 `CUSTOMER_MERGED [survivorId]`) swaps to the survivor with a toast and keeps the slot, length and add-ons.

## Implementation notes (running)

### Design decisions

### Deviations

### Tradeoffs

### Open questions
