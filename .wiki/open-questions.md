# Open questions

Unresolved questions for BookTheSport. A question is a top-level bullet under a `##` / `###` section; its answer is recorded in place as a `- Resolved …` sub-bullet. Landed only via `/wiki-sync`.

## Setup (2026-10-29)

- **`HOSTNAME` config variable collides with the shell.** Git Bash and Linux shells export `HOSTNAME=<machine name>`, which overrides the api's `.env` value, so the api binds to the machine's IPv6 address and `localhost` is refused. Workaround: `HOSTNAME=0.0.0.0 npm run start:dev`. Renaming the variable (e.g. `HOST`) deviates from the backend reference and needs an ADR.
- **Stack-lock ADR not yet landed.** The scaffolds follow the default stacks, overriding the handoff's Spring Boot 3 + Next.js (owner decision 2026-10-29). Deviations reported by the scaffolds: api sample renamed `demo`; Expo SDK 58 instead of 57 (Jest 30, expo-router `root: './app'`, MMKV v4 API, async query persister); mobile knip `ignoreBinaries: ["maestro"]`. Land via `/wiki-sync` or the first `software-architect` run.
  - Resolved 2026-10-29: landed as ADR-0001 (and ADR-0002 for the design decision).
