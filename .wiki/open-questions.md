# Open questions

Unresolved questions for BookTheSport. A question is a top-level bullet under a `##` / `###` section; its answer is recorded in place as a `- Resolved …` sub-bullet. Landed only via `/wiki-sync`.

## Setup (2026-10-29)

- **`HOSTNAME` config variable collides with the shell.**  Git Bash and Linux shells export `HOSTNAME=<machine name>`, which overrides the api's `.env` value, so the api binds to the machine's IPv6 address and `localhost` is refused. Workaround: `HOSTNAME=0.0.0.0 npm run start:dev`. Renaming the variable (e.g. `HOST`) deviates from the backend reference and needs an ADR.
  - Resolved 2026-10-29: renamed to `HOST` (ADR-0013).
- **Stack-lock ADR not yet landed.** The scaffolds follow the default stacks, overriding the handoff's Spring Boot 3 + Next.js (owner decision 2026-10-29). Deviations reported by the scaffolds: api sample renamed `demo`; Expo SDK 58 instead of 57 (Jest 30, expo-router `root: './app'`, MMKV v4 API, async query persister); mobile knip `ignoreBinaries: ["maestro"]`. Land via `/wiki-sync` or the first `software-architect` run.
  - Resolved 2026-10-29: landed as ADR-0001 (and ADR-0002 for the design decision).

## Spec generation (2026-10-29)

Raised by `/generate-spec-from-materials`; each mirrors a tag in `docs/spec.md` §11.

- **First payment gateway.** Recommendation: Comgate (centres already have contracts, lower fees on small CZK payments, bank buttons, Google Pay and Apple Pay); Stripe with Connect second. Confirm current Comgate fees, test mode and recurring-payment approval; lock in an ADR (spec PAY-1).
  - Resolved 2026-10-29: Comgate first, verified from its public 2026 Start price list and API docs (owner will not contact Comgate). Details in spec PAY-1 and XC-9; the ADR is software-architect's.
- **Keycloak tenant model.** Recommendation: one realm; staff centre memberships and roles as token claims; one customer identity across centres with a profile per centre (spec §6).
  - Resolved 2026-10-29: one realm and one customer identity with a profile per centre; staff memberships and roles live in the api database, not in token claims (ADR-0003).
- **Custom-domain TLS and address-to-centre mapping** (spec XC-4, §6).
  - Partly resolved 2026-10-29: address-to-centre mapping by ADR-0009; TLS for custom domains stays open until the first custom-domain centre.
- **Hosting and the secret store per environment** (spec XC-18, §6).
- **MultiSport partner API access** for software vendors, and how Centrum Viktoria records MultiSport visits today (spec BEN-6).
- **GTS Alive (ISIC) verification API terms** for a software vendor (spec STU-3).
- **Centrum Viktoria padel price tables:** are the two tables summer and winter seasons? (spec §11).
- **"Student confirmations" at Centrum Viktoria:** what are they, and do other centres use similar schemes? Modelled as a benefit card provider meanwhile (spec BEN-1).
- **VAT:** are typical centres VAT payers, and which rates apply to court hire versus passes and vouchers? Needs an accountant before P2 (spec PRC-8, PAY-4).
- **GDPR processing contract template** between the operator and each centre; legal input before the first paying centre (spec XC-17).

## Data model (2026-10-29)

- **Import tooling has no feature card.** Spec XC-27 puts the import tooling (canonical format, dry-run report, first adapter) in P3, but no `.wiki/features/` card owns it. Create one with `/change-request` before P3 starts; the data model side is ADR-0007.

## Platform foundation (2026-10-29)

- **Production redirect URIs per centre host.** Keycloak has no wildcard hosts; PLT-1 must register each centre host (admin API or deploy step), in tension with ADR-0003's "no admin-API sync". Owner: platform-administration.
- **Custom domains on the platform's own domain.** A `custom_domain` must never equal or sit under a `CENTRE_BASE_DOMAINS` entry; the write path must reject it. Owner: platform-administration.
- **Suspended centre in the web.** A `suspended` centre currently boots like an active one; what guests and staff see is platform-administration's call.
- **Rate-limit store and budget split.** In-memory limits hold for one replica only; a few client IPs at the per-client limit can exhaust a centre's total budget (ADR-0012). Revisit with hosting.
- **Production `/api` routing.** `web/nginx.conf` has no `/api` location; the ingress must route `/api` to the api same-origin (ADR-0009). Hosting decides.
- **Brand colours as non-text marks.** Only text on the accent is guaranteed 4.5:1; the availability dot, selection ring and focus outline are not checked for 3:1 (WCAG 1.4.11). Owner: centre-look (TEN-3).
- **Saving the customer's language choice.** The web reads a stored `bts-language` override but nothing writes it yet (NFR-7 "a customer can switch"). Owner: accounts-sign-in or the customer profile.
- **Court popover width.** The mockup's court popover is 320 px wide, the shared dropdown sizes to content (≥ 260 px); the consuming card decides.
