# BookTheSport — wiki index

Multi-tenant SaaS booking and management system for sports and leisure centres: online booking, online payments, passes and credit, QR check-in at reception, each centre in its own look.

This directory is the project's persistent agent memory (CLAUDE.md "Wiki protocol"). `/wiki-sync` is the only writer; `patches.md` is the one exception (`/patch` appends to it directly).

## Feature status

Cards live in `features/<slug>.md`; rows are seeded by `/bootstrap-features-from-spec`.

| Feature | Release | Status | Spec refs | Owner agents |
|---|---|---|---|---|

## Pages

- [decisions.md](decisions.md) — ADRs, append-only
- [patterns.md](patterns.md) — recurring implementation patterns
- [glossary.md](glossary.md) — domain terms
- [open-questions.md](open-questions.md) — unresolved questions ledger
- [patches.md](patches.md) — the `/patch` ledger
- [dev-environment.md](dev-environment.md) — stack-up commands, ports, test users
