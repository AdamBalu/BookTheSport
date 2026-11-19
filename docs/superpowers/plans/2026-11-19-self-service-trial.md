# Self-service trial — LOCKED plan

Owner, 2026-11-19: "i want a demo that I can send to anyone (everyone)"; "as little info needed as possible - just the centre's name"; "when multiple people try to log in at the same time, it will work for them and show them their own data". Owner chose the built-in test payment page (design §12 q1) and supplied the Turnstile site key `0x4AAAAAAGIwGkq00oywKE4k`.

**Binding design:** `docs/superpowers/specs/2026-11-19-self-service-trial-design.md`. Every task below implements the design section it names; the design's contract (§2), schema (§5), security table (§6), dependency rules (§7) and tests (§8) bind. Proposed spec ID PLT-5 (design §11). Fidelity: strict; the trial banner and ribbon are inline lines with existing components (no new cards), the site section follows the site's existing hero styles.

**Hosting for now:** the owner's PC through the Cloudflare tunnel (`*.bookthesport.com` → the public proxy), until the Hetzner server exists. Nothing in the code may assume the PC; hosts come from config as designed.

## Batches and owners

| Batch | Task (design §9) | Owner | Risk |
|---|---|---|---|
| 1 | A1 schema + migrations + ERD; A2 `CentreFactory` | api-dev | high |
| 1 ∥ | A3 shared sample writer (seed helpers moved to `src/platform/trials/sample/`, id factory, `trial-sample.ts`, `TrialSampleWriter`) | api-dev | high |
| 2 | A4 trial access; A5 public endpoints, Turnstile, caps, CORS, runner | api-dev | high |
| 3 | A7 mail suppression, `centre-context.trial`, noindex; A6 expiry + purge | api-dev | high |
| 3 ∥ | W1 `#trial-login`, banner, ribbon, hidden restricted actions | web-dev | low |
| 3 ∥ | S1 site button + trial section | main thread / web-dev | medium |
| 4 | A8 + W2 test payment page; W3 console filter | api-dev, web-dev | high |
| 5 | O1 (PC tunnel now, server later); Q1 Playwright | main thread, quality-engineer | medium |

Online payments on the PC already go through the local fake gateway, so the trial is usable before batch 4.

## Implementation notes (running)
