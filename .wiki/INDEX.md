# BookTheSport — wiki index

Multi-tenant SaaS booking and management system for sports and leisure centres: online booking, online payments, passes and credit, QR check-in at reception, each centre in its own look.

This directory is the project's persistent agent memory (CLAUDE.md "Wiki protocol"). `/wiki-sync` is the only writer; `patches.md` is the one exception (`/patch` appends to it directly).

## Feature status

Cards live in `features/<slug>.md`; rows are seeded by `/bootstrap-features-from-spec`.

| Feature | Release | Status | Spec refs | Owner agents |
|---|---|---|---|---|
| [Platform foundation](features/platform-foundation.md) | R1 (P0) | Done | §3, §5, §6, XC-1–XC-26 (core), NFR-1–NFR-12, ARC-1–ARC-6 | software-architect, api-dev, web-dev |
| [Centre look](features/centre-look.md) | R1 (P0) | Done | §4.1, TEN-1–TEN-6, ADM-3 | software-architect, api-dev, web-dev |
| [Platform administration](features/platform-administration.md) | R1 (P0) | Done | §4.17, PLT-1–PLT-3, XC-6, XC-20 | software-architect, api-dev, web-dev |
| [Accounts and sign-in](features/accounts-sign-in.md) | R1 (P1) | Done | §4.2, AUTH-1–AUTH-6 (excl. AUTH-3), ADM-2 | software-architect, api-dev, web-dev |
| [Resources and opening hours](features/resources-opening-hours.md) | R1 (P1) | Done | §4.3, RES-1–RES-8 (excl. RES-6) | software-architect, api-dev, web-dev |
| [Pricing](features/pricing.md) | R1 (P1) | Done | §4.4, PRC-1–PRC-10 (PRC-7 snapshot with customer-booking), XC-8, XC-26 | software-architect, api-dev, web-dev |
| [Customer booking](features/customer-booking.md) | R1 (P1) | Done | §4.5, BKG-1–BKG-18 (excl. BKG-12), XC-12 | software-architect, api-dev, web-dev |
| [Customer search and customer card](features/customers.md) | R1 (P1) | Done | §4.7, CUS-1–CUS-7 | software-architect, api-dev, web-dev |
| [Reception calendar](features/reception-calendar.md) | R1 (P1) | Done | §4.6, CAL-1–CAL-7 | software-architect, api-dev, web-dev |
| [Check-in](features/check-in.md) | R1 (P1) | Done | §4.8, CHK-0–CHK-3 | software-architect, api-dev, web-dev |
| [Benefit cards](features/benefit-cards.md) | R1 (P1) | Done | §4.12, BEN-1–BEN-5 | software-architect, api-dev, web-dev |
| [Student status](features/student-status.md) | R1 (P1) | Done | §4.13, STU-1–STU-2 | software-architect, api-dev, web-dev |
| [Notifications](features/notifications.md) | R1 (P1) | Done | §4.14, NOT-1–NOT-3 | software-architect, api-dev |
| [Customer data (GDPR)](features/customer-data-gdpr.md) | R1 (P1) | Done | §4.15, GDPR-1–GDPR-4, XC-16, XC-17 | software-architect, api-dev, web-dev |
| [Centre administration](features/centre-administration.md) | R1 (P1) | Done | §4.16, ADM-1, ADM-5 (ADM-4 with payments) | software-architect, api-dev, web-dev |
| [Payments](features/payments.md) | R1 (P2) | Done | §4.9, PAY-1–PAY-6, XC-9, XC-11, XC-13, XC-23 | software-architect, api-dev, web-dev |
| [Credit and deposits](features/credit.md) | R1 (P2) | Done | §4.10, CRD-1–CRD-6 (excl. CRD-4) | software-architect, api-dev, web-dev |
| [Passes, memberships and vouchers](features/passes-memberships-vouchers.md) | R1 (P3) | Done | §4.11, PAS-1–PAS-3, MEM-1–MEM-2, VOU-1–VOU-3 | software-architect, api-dev, web-dev |
| [Data migration](features/data-migration.md) | R1 (P3) | Done | XC-27, XC-6, XC-20, GDPR-1–GDPR-4 | software-architect, api-dev, web-dev |
| [Centre modules](features/centre-modules.md) | After P3 | Done | §4.18, MOD-1–MOD-5, CHK-5 | software-architect, api-dev, web-dev |
| [Sport and surface presets](features/sport-presets.md) | After P3 | Done | RES-9, RES-10 | software-architect, api-dev, web-dev |
| [Installable web app (PWA)](features/installable-app.md) | P7 | Discovery | §1.2 P7 (requested) | software-architect, web-dev, api-dev |

## Pages

- [decisions.md](decisions.md) — ADRs, append-only
- [decisions-archive.md](decisions-archive.md) — ADR-0001–ADR-0036, in force, moved verbatim
- [decisions-archive-2.md](decisions-archive-2.md) — ADR-0037–ADR-0071, in force, moved verbatim
- [decisions-archive-3.md](decisions-archive-3.md) — ADR-0072–ADR-0111, the five cards closed 2026-10-31 and the money cards, in force
- [decisions-archive-4.md](decisions-archive-4.md) — ADR-0112–ADR-0131, the import's founding decisions and the 2026-10-31/11-01 process and money calls, in force
- [patterns.md](patterns.md) — recurring implementation patterns
- [glossary.md](glossary.md) — domain terms
- [open-questions.md](open-questions.md) — unresolved questions ledger, with the "Before the first live centre" list
- [open-questions-archive.md](open-questions-archive.md) — its oldest sections, open items still stand, and questions closed since
- [patches.md](patches.md) — the `/patch` ledger
- [dev-environment.md](dev-environment.md) — stack-up commands, ports, test users
