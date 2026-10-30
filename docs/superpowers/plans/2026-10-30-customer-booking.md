# Customer Booking Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** a customer picks a free time on a court (calendar or time-slot mode), holds it, confirms it with pay later, and sees, cancels and exports their bookings. The admin sets the booking rules.

**Architecture:** see the design. In short:
- `src/booking` holds the bookings, the pure free-time and slot-grid definitions, holds that expire lazily and are swept by cron, cancellation-policy versions and watches;
- `src/sales` holds the orders, lines and due parts behind a `SETTLEMENT` port, with an interim binding until a card posts money;
- the database's `booking_no_overlap` exclusion constraint is the only overlap guarantee (XC-7).

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite, React 19, MUI 9, TanStack Query, Orval, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-30-customer-booking-design.md`. It is binding and cited as §N. Its §11 is the task list: files, interfaces, tests and evidence per task. This plan does not repeat it.
- Spec IDs: BKG-1–BKG-11, BKG-13–BKG-18, XC-7, XC-12, XC-25, NFR-3, NFR-4, PRC-7.
- Mockups: the anchors on `.wiki/features/customer-booking.md`.

## Global Constraints

- **Effective fidelity: strict.**
  - Gap drawings G1–G31 (§9.2) land before phase D.
  - Each deviation D1–D8 (§9.1) is recorded by the web task that ships it.
- **No online payment in v1 (§1.1).**
  - A hold is made only if pay later can finish it; otherwise 409 `ONLINE_PAYMENT_UNAVAILABLE`.
  - Refunds give 409 `REFUND_UNAVAILABLE`.
  - Settlement only goes through the port (§7.1).
- **Copy:**
  - All copy goes through `t()`, in cs and en.
  - Copy promises only what the system does. E-mail delivery belongs to the notifications card, so never claim it was sent.
- **Data rules:**
  - Never edit an applied migration.
  - `docs/erd.md` changes in the same commit as the schema.
  - Every mutation writes exactly one audit entry.
- **Gates (owner, 2026-10-30):**
  - Per task: `ts:check`, `lint:check`, `knip`, and the touched feature's tests only.
  - The full `node scripts/verify.mjs` runs at phase end, before QE.
  - The real-runtime evidence named in §11 is still required per task.
- **Parallel agents:**
  - Work in your own worktree of origin/main and commit from it.
  - Advance main with `git update-ref refs/heads/main NEW OLD`, check `HEAD^ == OLD`, then push.
  - Never touch `git stash`.
  - Never use ports 4173 or 8113–8115 (the owner's live copy).
  - No booking task touches `web/src/features/price-lists/`.

## Owner questions (§14)

1. Prepaid bookings send the customer to the desk until Payments ships. Proceeding with the recommended **yes**, pending the owner.
2. New-centre defaults: no cancellation fees, no-show fee 0 %, hold 15 min, the repeat-canceller rule off, refunds to credit. Proceeding with the recommended **yes**, pending the owner.

## Phases

- **A:** T1.
- **B:** T2, T3 and T6 in parallel.
- **C:** T4 and T5 in parallel.
- **D:** T7, T8 and T10 in parallel. Needs G1–G31 drawn.
- **E:** T9.
- **F:** QE.

## Implementation notes (running)

### Design decisions

### Deviations

### Tradeoffs

### Open questions
