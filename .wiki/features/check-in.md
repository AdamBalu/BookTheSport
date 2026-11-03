# Check-in

**Slug:** `check-in`
**Release:** R1 (P1)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit
**LOCKED plan:** [2026-10-31-check-in.md](../../docs/superpowers/plans/2026-10-31-check-in.md)
**Design:** [2026-10-30-check-in-design.md](../../docs/superpowers/specs/2026-10-30-check-in-design.md) (API §4, seed §9, deviations D1–D7 and gap drawings G-K1–G-K21 §10)
**Testing guide:** [docs/testing-guide.md](../../docs/testing-guide.md)

## Spec refs

- §4.8 — Check-in (CHK)
- Requirement IDs: `CHK-0`–`CHK-3`
- After P3: `CHK-5`, entry with no booking at a centre with Rezervace off, built by [centre-modules](centre-modules.md) ([design §6](../../docs/superpowers/specs/2026-11-02-centre-modules-design.md), ADR-0148)
- Out of scope for R1: `CHK-4` (P6, turnstiles and doors through the local box)
- Related: `XC-25` (attendance per person per day), `BKG-10` (checked in / completed statuses), `BEN-3`, `STU-1`

## Mockup anchors

- [`screen-reception-check-in`](../../docs/html/files/mockups.html#screen-reception-check-in) — camera QR scan, one-action check-in with what needs attention
- [`screen-kiosk-self-check-in`](../../docs/html/files/mockups.html#screen-kiosk-self-check-in) — the entrance tablet
- [`screen-admin-booking-rules`](../../docs/html/files/mockups.html#screen-admin-booking-rules) — check-in setting (only when needed / off / everyone, self check-in)
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## Binding invariants

- One reasons evaluation (`CheckInReasonsService`) for the scanner, the arrivals list, the kiosk and the completion sweep; money only through `SETTLEMENT`.
- `completed` only by the sweep or `completeIfDone`; `checked_in` is final; a no-show may follow `completed`; nothing becomes a no-show automatically.
- Every check-in writes one live `Attendance` per participant under the profile share lock; undo soft-deletes it the same day.
- Every write is version-checked and races answer 409, never 404. `checkInCore` writes its rows in id order, so a desk and a kiosk taking one order's courts the other way round cannot deadlock.
- The kiosk token is hashed at rest, redacted in logs, accepted only by `POST /self-check-in`; the kiosk shows a first name only. The web sends no bearer on a request that carries `X-Kiosk-Token`, so a revoked tablet can sign nobody out.
- No QR or kiosk token in URLs, logs or events.
- Siblings stay same-start: only same-start courts are offered in one action; the others check in on their own, each with its own QR (plan P6).
- A re-verified student keeps the confirmed price, and the result says so (owner).
- A desk scanner reads from a capture-phase window listener (`useDeskScanner`), so its Enter can never press a stale row or confirm an open dialog; a pasted or wedge token calls the lookup directly and never goes through the customer search.

## Device handoffs (not verified by any agent)

- Real tablet and phone camera at a desk (only Chromium's fake camera and the real `qr-scanner` worker ran). Needs https on the centre's network.
- USB or wedge scanner on a Czech Windows layout: `useDeskScanner` reads a burst by key and by physical code; it was tested with key events through Chrome's input layer only.
- A tablet left on the kiosk screen for a whole day.

## Dependencies

- [[customer-booking]], [[customers]], [[platform-foundation]]

## Open questions

- See "Closing notes for the P1 cards (2026-10-31)" in [open-questions.md](../open-questions.md).

## ADRs affecting this feature

- ADR-0072, ADR-0073, ADR-0074; with modules ADR-0146 (`effectiveCheckInMode`), ADR-0148; also ADR-0016, ADR-0038, ADR-0041, ADR-0042, ADR-0066, ADR-0067.

## Regression specs

- `e2e/web/specs/check-in-desk.spec.ts`, `e2e/web/specs/check-in-entries.spec.ts`, `e2e/web/specs/check-in-fidelity.spec.ts`, `e2e/web/specs/check-in-modes.spec.ts`, `e2e/web/specs/check-in-panel.spec.ts`, `e2e/web/specs/check-in-rules.spec.ts`, `e2e/web/specs/check-in-security.spec.ts`, `e2e/web/specs/self-check-in.spec.ts`; helpers `e2e/web/support/check-in.ts`, `e2e/web/support/qrVideo.ts`.

## Seed data requirements

- `api/prisma/seed/check-in.seed.ts`, design §9, with plan P1 and P2. Ids in `CHECK_IN_IDS`. Reseed between 8:00 and 20:00 so the scenarios fall today with check-in open.

## Notes

- The calendar's binding note on no-shows after the end is answered by design §2.5: no-show from `completed`.
- Closed 2026-10-31 on QE's judgement after the Playwright pass. Caveat: `check-in-modes.spec.ts` once failed on `booking_no_overlap`, not reproduced.
- Copy (owner): document groups are generic, so check-in and the customer card both read "Ověřit: {group}", "Doklad platí do", "Uložit ověření"; `VerifyDocumentDialog` has one copy, and the student-cap icon stays on document groups. Gender-neutral labels: "Check-in už proběhl", "Status už neplatí", "Nedostavení".
- The result column is sticky from two columns up (not drawn), because with a long arrivals list a scan's result was off screen.
- "Vypnuto" saves `selfCheckIn: false` (the api refuses the pair), so an admin leaving "Vypnuto" turns the toggle back on; the tablets stay paired. G-K20's caption says otherwise.

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
