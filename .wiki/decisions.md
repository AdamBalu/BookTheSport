# Decisions (ADRs)

Architecture decision records for BookTheSport. **Append-only**: an existing ADR is never edited — it is superseded by a new ADR that references the old one by ID. Entries land only via `/wiki-sync`.

## ADR-0001 — Stack lock: agent-stack default stacks

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** `api/`, `web/` and `mobile/` use the agent-stack default stacks, as scaffolded by `/setup-project`: NestJS 11 + Prisma 7 + PostgreSQL 17 + Keycloak 26 (realm `bookthesport`); React 19 + Vite 8 + MUI 9 + TanStack Query 5; Expo SDK 58 + React Native 0.88 + Paper 5. TypeScript ~6.0 everywhere. Gate tools: ESLint 10, knip 6, jscpd 5 (threshold 3), dependency-cruiser 18.
- **Supersedes:** the "Stack (decided)" section of `docs/materials/booking-system-handoff.md` (Spring Boot 3 + Next.js). Owner decision, 2026-10-29.
- **Why:** every agent-stack agent, reference blueprint, `/generate-erd` sync mode and the OpenAPI → Orval client pipeline assume the defaults. The handoff's binding rules carry over unchanged and are implemented in this stack: PostgreSQL row-level security per `centre_id`, the exclusion constraint against double bookings, ledger-based balances, prices computed only on the server, per-centre look applied as CSS variables without a flash of the wrong design.
- **Deviations from the reference implementations:**
  - Sample modules are named `demo` (`DemoItem`, `/demo/items`) instead of `products`; deletable.
  - Placeholder roles `USER`, `TECH_ADMIN`, `PRODUCTS_ADMIN` remain until the first feature that defines the BookTheSport role model.
  - CI (`.github/workflows/ci.yml`) runs one matrix job per tool per workspace.
  - Keycloak runs `start-dev` with its embedded database; two public PKCE clients, `bookthesport-web` and `bookthesport-mobile` (`keycloak/realm-export.json`).
  - web: `useRoles` narrows roles with a type guard because typescript-eslint flags the reference's cast (`no-unsafe-enum-assignment`).
  - mobile: Expo SDK 58 instead of the validated 57, which brings Jest 30, `@react-native/jest-preset`, the expo-router route root pinned to `./app` in `mobile/app.config.ts` (SDK 58 otherwise picks `src/app/`), the MMKV v4 API, and the async query persister (the sync one is deprecated). knip `ignoreBinaries: ["maestro"]` (external CLI) and an eslint ignore for the generated `expo-env.d.ts`, each with its reason inline.
  - Dependency overrides within current majors to clear audited advisories (`api/package.json`, `mobile/package.json`, commit 86d9771). The remaining findings need a major bump inside expo, eas-cli or jest tooling, or have no fixed release (`deepmerge`); all of them are dev/build tooling, not shipped code.

## ADR-0002 — One base design, no skin families in version 1

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** Version 1 ships one base design built on the owner's own design language. The skin families in the handoff (Clean, Sport, Handmade, Premium) are not built now. A centre's own look in version 1 is its logo and brand colours, possibly a font pair from a curated list, applied as values on top of the base design.
- **Supersedes:** the "Each centre its own look" skin-family requirement in `docs/materials/booking-system-handoff.md`, for version 1.
- **Why:** one genuinely great base design brings more value than several themes; building skins now would cost time without customer value.
- **Binding:** components read only named design values (CSS variables / theme tokens), never hardcoded colours, fonts or radii, so skins remain a cheap later addition.
