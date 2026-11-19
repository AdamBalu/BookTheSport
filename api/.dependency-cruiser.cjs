/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'not-to-unresolvable',
      comment: 'Every import must resolve. An unresolvable edge hides the cycles and boundary violations behind it.',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-circular',
      comment: 'No dependency cycles.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-orphans',
      comment:
        'Every module is imported by something. Entries, config files, type declarations, test config and specs are the exceptions. No nested quantifiers in these patterns: dependency-cruiser rejects what safe-regex flags as unsafe.',
      severity: 'error',
      from: {
        orphan: true,
        pathNot: [
          '(^|/)\\.[^/]+\\.(js|cjs|mjs|ts|cts|mts|json)$',
          '\\.d\\.ts$',
          '(^|/)tsconfig[^/]*\\.json$',
          '^src/main\\.ts$',
          '^src/cron/',
          '^src/import/cli/import\\.ts$',
          '^prisma\\.config\\.ts$',
          '^prisma/seed/index\\.ts$',
          '^prisma/seed/volume\\.ts$',
          '^codegen/',
          '\\.e2e-spec\\.ts$',
          '^test/config/',
        ],
      },
      to: {},
    },
    {
      name: 'not-to-spec',
      comment: 'Production code never imports test code.',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: ['\\.(spec|e2e-spec|test)\\.ts$', '^test/'] },
    },
    {
      name: 'no-cross-workspace-source-imports',
      comment:
        'Workspaces talk over HTTP and the generated client only. Never a relative import into a sibling workspace.',
      severity: 'error',
      from: {},
      to: { path: '(^|/)\\.\\./(api|web|mobile|e2e)/' },
    },
    // Architectural boundaries, one named rule per boundary (CLAUDE.md "Static analysis doctrine" 7):
    {
      name: 'core-not-to-domain',
      comment:
        'platform-foundation design: the cross-cutting core (tenancy, throttling, prisma, auth, config, logging, common, utils) never depends on a domain module; domain modules depend on the core. Trial design §3.2, §7: AccessGuard asks the trial access port, which imports only the core.',
      severity: 'error',
      from: { path: '^src/(tenancy|throttling|prisma|auth|config|logging|common|utils)/' },
      to: {
        path: '^src/',
        pathNot: [
          '^src/(tenancy|throttling|prisma|auth|config|logging|common|utils|health|api|apis)/',
          '^src/platform/trials/trial-access\\.port\\.ts$',
        ],
      },
    },
    {
      name: 'centre-modules-pure',
      comment:
        'centre modules design §15: the module set and its rules are pure, read by the guard, the jobs and the import alike. What throws sits beside it in require-module.ts.',
      severity: 'error',
      from: { path: '^src/tenancy/centre-modules\\.ts$' },
      to: { path: '^(src/(?!tenancy/centre-modules)|node_modules/@nestjs)' },
    },
    {
      name: 'keycloak-admin-only-from-staff',
      comment:
        'accounts-sign-in design §10 (ADR-0017 draft): only the staff module talks to the Keycloak admin API; it holds a platform-admin-equivalent service account (risk R3). The identity mirror, customer data and the trials have their own, narrower rules below.',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/(staff|identity|customer-data|platform/trials|apis/keycloak-admin)/' },
      to: { path: '^src/apis/keycloak-admin/' },
    },
    {
      name: 'trials-keycloak-accounts-only',
      comment:
        'trial design §3.1: the anonymous trial reaches Keycloak only through KeycloakTrialAccounts (create a role-less account, register web hosts), its DTO types and the module, never the admin service: no code path from an anonymous request can grant a realm role.',
      severity: 'error',
      from: { path: '^src/platform/trials/' },
      to: {
        path: '^src/apis/keycloak-admin/',
        pathNot:
          '^src/apis/keycloak-admin/(keycloak-trial-accounts|keycloak-admin\\.dto|keycloak-admin\\.module)\\.ts$',
      },
    },
    {
      name: 'turnstile-only-from-trials',
      comment: 'trial design §7: Cloudflare Turnstile guards the anonymous trial signup and nothing else.',
      severity: 'error',
      from: { path: '^src/(?!platform/trials/|apis/turnstile/)' },
      to: { path: '^src/apis/turnstile/' },
    },
    {
      name: 'customer-data-deletes-keycloak-users-only',
      comment:
        'customer-data-gdpr design §8 (ADR draft C): customer data reaches Keycloak only through the user eraser and the read-only reader (their module and DTO types too), never the admin service.',
      severity: 'error',
      from: { path: '^src/customer-data/' },
      to: {
        path: '^src/apis/keycloak-admin/',
        pathNot:
          '^src/apis/keycloak-admin/(keycloak-user\\.eraser|keycloak-user\\.reader|keycloak-admin\\.dto|keycloak-admin\\.module)\\.ts$',
      },
    },
    {
      name: 'customer-data-public-surface',
      comment:
        'customer-data-gdpr design §8: outside src/customer-data/ only the steps port and the module are reachable; the app module, the cron entries and the platform (restore, the hourly task) reach what they need.',
      severity: 'error',
      from: { path: '^src/(?!customer-data/|app\\.module\\.ts$|cron/|platform/|import/)' },
      to: { path: '^src/customer-data/(?!(personal-data\\.port|customer-data\\.module)\\.ts$)' },
    },
    {
      name: 'customer-data-surface-from-import',
      comment:
        'data migration design §10.3: an anonymised source row takes the same fixed label, so the tool also reads the label constants, and the same surface as everyone else beyond that.',
      severity: 'error',
      from: { path: '^src/import/' },
      to: { path: '^src/customer-data/(?!(personal-data\\.port|customer-data\\.module|config)\\.ts$)' },
    },
    {
      name: 'personal-data-steps-inject-nothing',
      comment:
        'customer-data-gdpr design §7.1 (as merge-steps-inject-nothing): a personal-data step injects nothing, the transaction is an argument, so the binding module imports its class file only and no module cycle forms.',
      severity: 'error',
      from: { path: '^src/(booking/personal-data|customer-data/steps|products/data)/' },
      to: { path: '^node_modules/@nestjs/' },
    },
    {
      name: 'personal-data-map-pure',
      comment:
        'customer-data-gdpr design §2.1, §8: PERSONAL_DATA_MAP is plain data the catalog spec reads; it imports nothing of the app, the client or the frameworks.',
      severity: 'error',
      from: { path: '^src/customer-data/personal-data-map\\.ts$' },
      to: { path: '^(src/|generated|node_modules/@nestjs|node_modules/@prisma)' },
    },
    {
      name: 'booking-personal-data-step-binding',
      comment:
        'customer-data-gdpr design §7.1, §8 (as booking-merge-step-binding): the booking step is listed in the one fixed PERSONAL_DATA_STEPS array of personal-data-steps.module.ts, which imports its class file only.',
      severity: 'error',
      from: { path: '^src/(?!booking/|customer-data/personal-data-steps\\.module\\.ts$)' },
      to: { path: '^src/booking/personal-data/booking-personal-data\\.ts$' },
    },
    {
      name: 'identity-reads-keycloak-users-only',
      comment:
        'platform-administration design §10 T6 (ADR-0035 draft): the identity mirror re-reads a Keycloak user to repair a stale e-mail mirror, through the read-only KeycloakUserReader (its module and DTO types too), never the admin service.',
      severity: 'error',
      from: { path: '^src/identity/' },
      to: {
        path: '^src/apis/keycloak-admin/',
        pathNot: '^src/apis/keycloak-admin/(keycloak-user\\.reader|keycloak-admin\\.dto|keycloak-admin\\.module)\\.ts$',
      },
    },
    {
      name: 'customer-staff-isolated',
      comment:
        'accounts-sign-in design §10: the customer and staff modules never import each other; both may use src/identity/.',
      severity: 'error',
      from: { path: '^src/(customer|staff)/' },
      to: { path: '^src/(customer|staff)/', pathNot: '^src/$1/' },
    },
    {
      name: 'documents-store-private',
      comment:
        'centre-look design §9 (ADR-0025 draft): only the documents module touches the document store; everything else goes through DocumentService (the seed, outside src/, writes its images through the same driver).',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/documents/' },
      to: { path: '^src/documents/store/' },
    },
    {
      name: 'platform-db-private',
      comment:
        'platform-administration design §3 (ADR-0031 draft): the bts_platform client (BYPASSRLS) and PlatformDb are reachable from the platform module only, and from ImportDb, which drops to bts_import (data migration plan P14).',
      severity: 'error',
      from: { path: '^src/(?!platform/|import/db/)' },
      to: { path: '^src/platform/db/' },
    },
    {
      name: 'platform-module-leaf',
      comment:
        'platform-administration design §3: the platform module is a leaf; outside src/platform/ only AppModule, cron jobs and the import tool (data migration plan P14, through import-platform-surface) import it. The two ports are the exceptions: what is live (centre modules design §5) and the trial access (trial design §7).',
      severity: 'error',
      from: { path: '^src/(?!platform/|app\\.module\\.ts$|cron/|import/)' },
      to: {
        path: '^src/platform/',
        pathNot: ['^src/platform/centres/module-live\\.port\\.ts$', '^src/platform/trials/trial-access\\.port\\.ts$'],
      },
    },
    {
      name: 'trials-public-surface',
      comment:
        'trial design §7: outside src/platform/trials/ only the module and the access port are reachable; the port answers what AccessGuard, StaffService, the reconcile and the restrictions ask ("is this an exempt trial admin", "is this a trial centre").',
      severity: 'error',
      from: { path: '^src/(?!platform/trials/)' },
      to: { path: '^src/platform/trials/(?!trials\\.module\\.ts$|trial-access\\.port\\.ts$)' },
    },
    {
      name: 'module-live-sources-only',
      comment:
        'centre modules design §15: the platform console reaches the domains for what is live only through the one binding, module-live.module.ts. centre-factory.ts keeps the defaults a new centre is born with (trial design §1.2).',
      severity: 'error',
      from: {
        path: '^src/platform/centres/',
        pathNot: '^src/platform/centres/(module-live\\.module|centre-factory)\\.ts$',
      },
      to: { path: '^src/(booking|products|payments|sales|benefit-cards)/' },
    },
    {
      name: 'module-live-source-binding',
      comment:
        'centre modules design §15: a domain reader of what is live is listed in the one array of module-live.module.ts, which imports its class file; nothing else reaches it.',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/platform/centres/module-live\\.module\\.ts$' },
      to: {
        path: '^src/((booking|products|payments|benefit-cards)/modules/[a-z-]+-module-live|sales/credit/credit-module-live)\\.ts$',
      },
    },
    {
      name: 'snapshot-store-private',
      comment:
        'platform-administration design §3 (ADR-0034 draft): only SnapshotService and the store itself touch the encrypted snapshot store.',
      severity: 'error',
      // data migration design §15.5: src/import/files/ uses the same driver in a separate directory, for the encrypted source files.
      from: { path: '^src/(?!platform/snapshots/snapshot\\.service\\.ts$|platform/snapshots/store/|import/files/)' },
      to: { path: '^src/platform/snapshots/store/' },
    },
    {
      name: 'trial-sample-writer-only-from-provisioning-and-seed',
      comment:
        'self-service trial design §7: the sample writer and the seed composition moved into it are reached from the trials module (provisioning) and from prisma/seed/ only; no other source file writes sample rows.',
      severity: 'error',
      from: { path: '^src/(?!platform/trials/)' },
      to: { path: '^src/platform/trials/sample/' },
    },
    {
      name: 'catalogue-resolver-pure',
      comment:
        'resources-opening-hours design §7 (ADR-0039 draft): the availability resolver is a pure function: no Prisma, no generated client, no Nest. Its service loads the inputs.',
      severity: 'error',
      from: { path: '^src/catalogue/availability/availability\\.resolver\\.ts$' },
      to: { path: '^(src/prisma|generated|node_modules/@nestjs)' },
    },
    {
      name: 'catalogue-public-surface',
      comment:
        'resources-opening-hours design §7: outside src/catalogue/ only the module, the availability service and types, the closure-impact port and its binding module, (pricing design §6, ADR-0047) the local-time conversions, and (sport presets design §4.2) the pure presets are reachable (AppModule imports the module).',
      severity: 'error',
      from: { path: '^src/(?!catalogue/|app\\.module\\.ts$)' },
      to: {
        path: '^src/catalogue/(?!(catalogue\\.module|availability/(availability\\.(service|types)|local-time)|closures/closure-impact\\.(port|module)|presets/(sport-presets|preset-match))\\.ts$)',
      },
    },
    {
      name: 'catalogue-presets-pure',
      comment:
        'sport presets design §4.2: the preset list and the matcher are pure: no Nest and nothing outside src/catalogue/presets/ but the generated enums, so the backfill spec, the import and every reader share them.',
      severity: 'error',
      from: { path: '^src/catalogue/presets/' },
      to: { path: '^(src/(?!catalogue/presets/)|node_modules/@nestjs)' },
    },
    {
      name: 'local-time-only-in-catalogue',
      comment:
        'resources-opening-hours design §2.8 (ADR-0037 draft): local time is converted only in src/catalogue/availability/local-time.ts, the one importer of @date-fns/tz.',
      severity: 'error',
      from: { path: '^src/(?!catalogue/availability/local-time\\.ts$)' },
      to: { path: '^node_modules/@date-fns/tz' },
    },
    {
      name: 'pricing-engine-pure',
      comment:
        'pricing design §6 (ADR-0043): the quote engine is pure: no Nest, no Prisma, no generated client, nothing outside src/pricing/engine/ but the catalogue local-time conversions. Its service loads the inputs.',
      severity: 'error',
      from: { path: '^src/pricing/engine/' },
      to: {
        path: '^(src/(?!pricing/engine/|catalogue/availability/local-time\\.ts$)|generated|node_modules/@nestjs|node_modules/@prisma)',
      },
    },
    {
      name: 'pricing-public-surface',
      comment:
        'pricing design §6: outside src/pricing/ only the module, the quote service, the engine types and money helpers, the curated VAT rates (payments design §2.10), the validity rule, the default group and the membership grants (customers design §2.4) are reachable (AppModule imports the module). Self-service trial design §1.2: the sample writer in src/platform/trials/sample/, moved from the demo seed, quotes its seeded bookings through the engine as the seed did.',
      severity: 'error',
      from: { path: '^src/(?!pricing/|app\\.module\\.ts$|platform/trials/sample/)' },
      to: {
        path: '^src/pricing/(?!(pricing\\.module|quotes/pricing-quote\\.service|engine/(pricing\\.types|money)|vat-rates|customer-groups/(group-validity|default-group|group-memberships\\.service)|price-lists/price-list\\.rules)\\.ts$)',
      },
    },
    {
      name: 'booking-free-time-pure',
      comment:
        'customer-booking design §8 (ADR draft E): free time, the slot grid, the alternatives, the effective status, the cancellation fee, the .ics and the watch parts are pure: no Nest, no Prisma, no generated client, nothing outside each other but the catalogue availability types and local-time conversions and the pricing engine types and money helpers.',
      severity: 'error',
      from: {
        path: [
          '^src/booking/availability/(free-time|slot-grid|alternatives)\\.ts$',
          '^src/booking/(cancellation/cancellation-fee|bookings/booking-status|me/ics|watches/watch-part)\\.ts$',
        ],
      },
      to: {
        path: '^(src/(?!booking/(availability/(free-time|slot-grid|alternatives)|bookings/booking-status|cancellation/cancellation-fee|watches/watch-part)\\.ts$|catalogue/availability/(availability\\.types|local-time)\\.ts$|pricing/engine/(money|pricing\\.types)\\.ts$)|generated|node_modules/@nestjs|node_modules/@prisma)',
      },
    },
    {
      name: 'reception-calendar-pure',
      comment:
        'reception-calendar design §9: attention, the grid span, the staff fee preview and the desk rules are pure: no Nest, no Prisma, no generated client, nothing outside each other but the effective status, the cancellation fee, the ended tenders, the catalogue availability types and local-time conversions and the pricing engine types and money helpers.',
      severity: 'error',
      from: { path: '^src/booking/(calendar/(attention|grid-span)|desk/(staff-fee-preview|desk-rules))\\.ts$' },
      to: {
        path: '^(src/(?!booking/(calendar/(attention|grid-span)|desk/(staff-fee-preview|desk-rules)|bookings/booking-status|cancellation/(cancellation-fee|ended-tenders))\\.ts$|catalogue/availability/(availability\\.types|local-time)\\.ts$|pricing/engine/(money|pricing\\.types)\\.ts$)|generated|node_modules/@nestjs|node_modules/@prisma)',
      },
    },
    {
      name: 'booking-court-limit-pure',
      comment:
        'customer-booking design §18.9: the effective court limit is pure: nothing outside src/common/ and the pricing money helpers but node built-ins.',
      severity: 'error',
      from: { path: '^src/booking/bookings/court-limit\\.ts$' },
      to: { path: '^(?!src/(common/|pricing/engine/money))', dependencyTypesNot: ['core'] },
    },
    {
      name: 'booking-order-fingerprint-pure',
      comment:
        'customer-booking design §18.9: the order fingerprint is pure: nothing outside src/common/ and the pricing money helpers but node built-ins. It lives in the pricing engine since the desk quote of several courts (reception-calendar) shares it with online orders.',
      severity: 'error',
      from: { path: '^src/pricing/engine/order-fingerprint\\.ts$' },
      to: { path: '^(?!src/(common/|pricing/engine/money))', dependencyTypesNot: ['core'] },
    },
    {
      name: 'check-in-pure',
      comment:
        'check-in design §8: the check-in rules, the reason rules and the completion rule are pure: no Nest, no Prisma, no generated client, nothing outside src/common/ but the effective status, the reasons port and the catalogue availability types and local-time conversions.',
      severity: 'error',
      from: { path: '^src/booking/(check-in/(check-in-rules|reason-rules)|completion/completion-rule)\\.ts$' },
      to: {
        path: '^(src/(?!booking/(bookings/booking-status|check-in/check-in-reasons\\.port)\\.ts$|catalogue/availability/(availability\\.types|local-time)\\.ts$|common/)|generated|node_modules/@nestjs|node_modules/@prisma)',
      },
    },
    {
      name: 'kiosk-minimal-surface',
      comment:
        'check-in design §8: the kiosk reaches only what self check-in needs: never the desk, the calendar, my bookings, availability, the customer desk or pricing.',
      severity: 'error',
      from: { path: '^src/booking/kiosk/' },
      to: { path: '^src/(booking/(desk|calendar|me|availability)/|customer-desk/|pricing/)' },
    },
    {
      name: 'notifications-core-generic',
      comment:
        'notifications design §8: the core imports no domain module; only its cron root wires the sources (ADR draft C).',
      severity: 'error',
      from: { path: '^src/notifications/(?!cron/notifications-cron\\.module\\.ts$)' },
      to: { path: '^src/(booking|customer-desk|sales|pricing|catalogue)/' },
    },
    {
      name: 'mail-layout-pure',
      comment:
        'notifications design §8: the layout, the escaping and the SMTP error classes are pure; the layout may use the escaping template, which imports nothing (§2.5).',
      severity: 'error',
      from: { path: '^src/notifications/mail/(mail-layout|mail-html|smtp-error)\\.ts$' },
      to: {
        path: '^(src/(?!notifications/mail/mail-html\\.ts$)|generated|node_modules/@nestjs|node_modules/@prisma|node_modules/nodemailer)',
      },
    },
    {
      name: 'nodemailer-only-in-smtp-sender',
      comment: 'notifications design §7.2: SmtpMailSender is the only binding of the mail port (ADR draft B).',
      severity: 'error',
      from: { path: '^src/(?!notifications/mail/smtp-mail-sender\\.ts$)' },
      to: { path: '^node_modules/nodemailer' },
    },
    {
      name: 'booking-mail-rules-pure',
      comment:
        'notifications design §8: the truth rules and the copy read only the source port and the booking statuses.',
      severity: 'error',
      from: { path: '^src/booking/notifications/booking-mail-(rules|copy)\\.ts$' },
      to: {
        path: '^(src/(?!notifications/notification-source\\.port|booking/bookings/booking-status)|node_modules/@nestjs|node_modules/@prisma)',
      },
    },
    {
      name: 'booking-public-surface',
      comment:
        'customer-booking design §8: outside src/booking/ only the module, the deposit a repeat late canceller holds (credit design §2.5), the closure-impact binding, the cron module and task, the default booking rules (for PlatformCentresService.create and the seed) and the calendar touch rule (reception-calendar design §9: check-in, payments and benefit-cards call it), the check-in reasons port and module and the completion service and task (check-in design §8: benefit-cards adds a reason source, payments calls completeIfDone), the booking mail source and the reminders task (notifications design §8), the personal-data step (customer-data-gdpr design §8; only from its binding, booking-personal-data-step-binding) and the pure settings rules (data migration plan M18, P14) are reachable, from every file outside the module: no importer is exempt (stricter than the design, T1 review M3); the customer desk has the same surface plus two files (booking-public-surface-desk).',
      severity: 'error',
      from: { path: '^src/(?!booking/|customer-desk/|products/entries/)' },
      to: {
        path: '^src/booking/(?!(booking\\.module|bookings/booking-deposit\\.service|bookings/booking-payment\\.service|closure-impact/booking-closure-impact|cron/(booking-cron\\.module|booking-holds-expire\\.task|booking-complete\\.task|booking-reminders\\.task)|rules/(default-booking-rules|booking-rules\\.validate)|calendar/booking-touch|check-in/check-in-reasons\\.(port|module)|completion/booking-completion\\.service|settlement/booking-settlement\\.service|notifications/booking-mail\\.source|personal-data/booking-personal-data|modules/booking-module-live)\\.ts$)',
      },
    },
    {
      name: 'entries-through-check-in-pure',
      comment:
        'centre modules design §15: an entry with no booking reuses the pure document rule of check-in and reaches nothing else of booking; booking-public-surface leaves this importer to this stricter rule.',
      severity: 'error',
      from: { path: '^src/products/entries/' },
      to: { path: '^src/booking/(?!check-in/reason-rules\\.ts$)' },
    },
    {
      name: 'booking-public-surface-desk',
      comment:
        'customers design §7.2, §9: the customer desk reaches booking through the same surface plus the customer bookings reader and the booking merge step (the step only from the merge module, booking-merge-step-binding).',
      severity: 'error',
      from: { path: '^src/customer-desk/' },
      to: {
        path: '^src/booking/(?!(booking\\.module|closure-impact/booking-closure-impact|cron/(booking-cron\\.module|booking-holds-expire\\.task)|rules/default-booking-rules|customer-summary/customer-bookings\\.reader|merge/booking-profile-merge)\\.ts$)',
      },
    },
    {
      name: 'booking-merge-step-binding',
      comment:
        'customers design §7.3: the booking merge step is listed in the one fixed PROFILE_MERGE_STEPS array of profile-merge.module.ts, which imports its class file only (as ADR-0038 binds closure impact).',
      severity: 'error',
      from: { path: '^src/customer-desk/(?!merge/profile-merge\\.module\\.ts$)' },
      to: { path: '^src/booking/merge/booking-profile-merge\\.ts$' },
    },
    {
      name: 'ledger-merge-step-binding',
      comment:
        'payments design §7.5, plan P6: the ledger merge step is listed in the one fixed PROFILE_MERGE_STEPS array of profile-merge.module.ts, which imports its class file and no other file of the ledger.',
      severity: 'error',
      from: { path: '^src/customer-desk/(?!merge/profile-merge\\.module\\.ts$)' },
      to: { path: '^src/sales/ledger/ledger-profile-merge\\.ts$' },
    },
    {
      name: 'customer-desk-public-surface',
      comment:
        'customers design §9: outside src/customer-desk/ only the module (AppModule) and the merge step port (the steps later cards add) are reachable.',
      severity: 'error',
      from: { path: '^src/(?!customer-desk/|app\\.module\\.ts$)' },
      to: { path: '^src/customer-desk/(?!(customer-desk\\.module|merge/profile-merge\\.port)\\.ts$)' },
    },
    {
      name: 'customer-search-query-pure',
      comment:
        'customers design §2.2, §9: the search query classifier and the support grant state derivation (in src/auth/, which the desk and the platform console share) are pure: no Nest, no Prisma, no generated client, no other source file.',
      severity: 'error',
      from: { path: '^src/(customer-desk/search/search-query|auth/authorization/support-grant-state)\\.ts$' },
      to: { path: '^(src/|generated|node_modules/@nestjs|node_modules/@prisma)' },
    },
    {
      name: 'merge-steps-inject-nothing',
      comment:
        'customers design §7.3: a merge step injects nothing (the transaction is an argument) and imports only the port, the booking status helpers and the client type, so no module cycle forms.',
      severity: 'error',
      from: {
        path: '^src/(booking/merge/booking-profile-merge|sales/ledger/ledger-profile-merge|products/merge/products-profile-merge|import/merge/import-profile-merge)\\.ts$',
      },
      to: {
        path: '^(node_modules/@nestjs/|src/(?!(customer-desk/merge/profile-merge\\.port|booking/bookings/booking-status|prisma/prisma\\.client|sales/ledger/(posting|balances))\\.ts$))',
      },
    },
    {
      name: 'sales-public-surface',
      comment:
        'customer-booking design §8 (ADR draft B), payments design §8, plan P6: outside src/sales/ only the module, OrdersService, the settlement port and its module, LedgerService, the pure cash rounding, the pure product postings, the number series and its defaults, the billing service, the refunds, the credit service, rules and anchor, its cron module and task, its mail source, the payment posting and its allocation are reachable, from every file outside the module: no importer is exempt (stricter than the design, T1 review M3), but the merge module lists the ledger merge step (ledger-merge-step-binding). Self-service trial design §1.2: the sample writer in src/platform/trials/sample/, moved from the demo seed, builds its seeded order lines and postings as the seed did.',
      severity: 'error',
      from: { path: '^src/(?!sales/|customer-desk/merge/profile-merge\\.module\\.ts$|platform/trials/sample/)' },
      to: {
        path: '^src/sales/(?!(sales\\.module|orders/orders\\.service|settlement/settlement\\.(port|module)|ledger/(ledger\\.service|cash-rounding|product-postings|opening-postings)|billing/(billing\\.service|number-series\\.service|default-number-series|number-pattern|retention)|refunds/refunds\\.service|payments/(payment-posting\\.service|allocation)|credit/(credit\\.service|credit-spend\\.service|credit-top-ups\\.service|credit-rules|credit-anchor|credit-module-live|cron/(credit-cron\\.module|credit-expiry\\.task)|notifications/credit-mail\\.source))\\.ts$)',
      },
    },
    {
      name: 'credit-mail-source-binding',
      comment:
        'notifications design §7.1, credit design §9: the credit mail source is listed in the notifications cron module, which imports its class file only.',
      severity: 'error',
      from: { path: '^src/(?!sales/credit/notifications/|notifications/cron/notifications-cron\\.module\\.ts$)' },
      to: { path: '^src/sales/credit/notifications/credit-mail\\.source\\.ts$' },
    },
    {
      name: 'credit-rules-pure',
      comment:
        'credit design §6, §9: the top-up amount rule, the expiry date and the expiry table are pure: no Nest, no Prisma, no generated client.',
      severity: 'error',
      from: { path: '^src/sales/credit/credit-rules\\.ts$' },
      to: { path: '^(generated|src/prisma|node_modules/@nestjs|node_modules/@prisma)' },
    },
    {
      name: 'ledger-private',
      comment:
        'payments design §8, plan P6: outside src/sales/ the ledger is its service, the pure cash rounding and the pure product postings (passes design §11); balances and the posting stay inside. Self-service trial design §1.2: the sample writer in src/platform/trials/sample/, moved from the demo seed, posts its seeded stories through the posting builders as the seed did.',
      severity: 'error',
      from: { path: '^src/(?!sales/|customer-desk/merge/profile-merge\\.module\\.ts$|platform/trials/sample/)' },
      to: { path: '^src/sales/ledger/(?!(ledger\\.service|cash-rounding|product-postings|opening-postings)\\.ts$)' },
    },
    {
      name: 'opening-postings-from-import',
      comment:
        'data migration design §7.2, plan P7, P14: the opening postings write as the import actor, so only the tool reaches them.',
      severity: 'error',
      from: { path: '^src/(?!sales/|import/)' },
      to: { path: '^src/sales/ledger/opening-postings\\.ts$' },
    },
    {
      name: 'sales-not-to-booking',
      comment:
        'customer-booking design §8 (ADR draft B): sales never depends on booking code; the ledger settlement reads booking tables through Prisma only.',
      severity: 'error',
      from: { path: '^src/sales/' },
      to: { path: '^src/booking/' },
    },
    {
      name: 'benefit-coverage-pure',
      comment:
        'benefit-cards design §2.3, §8: the coverage arithmetic is pure: no Nest, no Prisma, no generated client, no other source file.',
      severity: 'error',
      from: { path: '^src/benefit-cards/coverage/card-coverage\\.ts$' },
      to: { path: '^(src/|generated|node_modules/@nestjs|node_modules/@prisma)' },
    },
    {
      name: 'benefit-cards-public-surface',
      comment:
        'benefit-cards design §8: outside src/benefit-cards/ only the module, the uses service, the pure coverage and the reason source (listed in check-in-reasons.module.ts, ADR-0038) are reachable.',
      severity: 'error',
      from: { path: '^src/(?!benefit-cards/)' },
      to: {
        path: '^src/benefit-cards/(?!(benefit-cards\\.module|uses/benefit-card-uses\\.service|coverage/card-coverage|desk/benefit-reason\\.source|modules/benefit-module-live)\\.ts$)',
      },
    },
    {
      name: 'benefit-cards-not-to-domain',
      comment:
        'benefit-cards design §4, §8: the module owns the benefit tables and never writes a booking: booking calls it. It reaches booking only through the check-in reasons port, sales only through the settlement port, and neither the customer desk nor pricing.',
      severity: 'error',
      from: { path: '^src/benefit-cards/' },
      to: {
        path: '^src/(booking/(?!check-in/check-in-reasons\\.port\\.ts$)|sales/(?!settlement/settlement\\.port\\.ts$)|customer-desk/|pricing/)',
      },
    },
    {
      name: 'comgate-behind-port',
      comment:
        'payments design §8: everything Comgate-specific stays behind the gateway port; only the modules that bind the port may name the adapter.',
      severity: 'error',
      from: {
        path: '^src/(?!apis/comgate/|payments/payments\\.module\\.ts$|payments/cron/payments-cron\\.module\\.ts$)',
      },
      to: { path: '^src/apis/comgate/' },
    },
    {
      name: 'payments-not-from-domain',
      comment:
        'payments design §8: domain modules never reach the payments module; it calls them. The notifications cron module lists the mail source as its class file only (notifications §7.1).',
      severity: 'error',
      from: {
        path: '^src/(sales|booking|benefit-cards|customer|customer-desk|notifications|products)/',
        pathNot: '^src/notifications/cron/notifications-cron\\.module\\.ts$',
      },
      to: { path: '^src/payments/' },
    },
    {
      name: 'products-public-surface',
      comment:
        'passes design §11: outside src/products/ only the module, the tender, sale and holding services, the code gate, its route decorator and the pure discount and voucher helpers are reachable. The module and task of the worker are reachable for its entry file, the merge and data steps for their binding modules, and the mail source for the send worker. Self-service trial design §1.2: the sample writer in src/platform/trials/sample/, moved from the demo seed, sells its seeded passes over the pass uses as the seed did.',
      severity: 'error',
      from: { path: '^src/(?!products/|platform/trials/sample/)' },
      to: {
        path: '^src/products/(?!(products\\.module|tenders/products-tenders\\.service|sales/product-sales\\.service|holdings/holdings\\.(service|dto|enum)|holdings/holding-voids\\.service|codes/code-gate\\.service|codes/code-route|discounts/discount-inputs|vouchers/voucher-issuer\\.service|vouchers/voucher-code|vouchers/voucher-spend|cron/products-cron\\.module|cron/products-work\\.task|merge/products-profile-merge|data/products-personal-data|mail/membership-mail\\.source|modules/products-module-live)\\.ts$)',
      },
    },
    {
      name: 'product-rules-pure',
      comment:
        'passes design §11: what a pass covers and how far a customer can book are pure: no Nest, no Prisma, no generated client.',
      severity: 'error',
      from: {
        path: '^src/(products/passes/pass-coverage|products/vouchers/voucher-code|booking/availability/booking-horizon)\\.ts$',
      },
      to: { path: '^(generated|src/prisma|node_modules/@nestjs|node_modules/@prisma)' },
    },
    {
      name: 'products-not-to-domain',
      comment:
        'passes design §8.1, §11: the module never reaches booking, payments or the benefit cards: they call it. Of the customer desk and customer data it sees only the merge and data step ports.',
      severity: 'error',
      from: { path: '^src/products/' },
      to: {
        path: '^src/(booking|payments|benefit-cards|customer-desk|customer-data)/',
        pathNot:
          '^src/(customer-desk/merge/profile-merge\\.port|customer-data/personal-data\\.port|booking/check-in/reason-rules)\\.ts$',
      },
    },
    {
      name: 'gateway-cipher-private',
      comment:
        'payments design §8: a merchant secret is sealed and opened only inside gateway-account. Self-service trial design §1.4: the trial sample writer seals its test merchant until the trial_simulator provider (plan A8) needs no secret.',
      severity: 'error',
      from: { path: '^src/(?!payments/gateway-account/|platform/trials/sample/trial-sample-writer\\.ts$)' },
      to: { path: '^src/payments/gateway-account/gateway-secret\\.cipher\\.ts$' },
    },
    {
      name: 'gateway-credentials-in-payments',
      comment: 'payments design §8: decrypted credentials never leave the payments module.',
      severity: 'error',
      from: { path: '^src/(?!payments/)' },
      to: { path: '^src/payments/gateway-account/gateway-credentials\\.service\\.ts$' },
    },
    {
      name: 'billing-rules-pure',
      comment:
        'payments design §8: what a document prints, how long it is kept, how cash rounds and where money is allocated are pure rules: no Nest, no Prisma.',
      severity: 'error',
      from: {
        path: '^src/(sales/(billing/(document-lines|retention|number-pattern)|ledger/cash-rounding|payments/allocation)|payments/documents/billing-pdf)\\.ts$',
      },
      to: { path: '^(generated|src/prisma|node_modules/@nestjs|node_modules/@prisma)' },
    },
    {
      name: 'pdfkit-only-in-billing-pdf',
      comment:
        'payments design §8, passes design §11: pdfkit stays behind the two pure renderers, a billing document and a voucher.',
      severity: 'error',
      from: { path: '^src/(?!payments/documents/billing-pdf\\.ts$|products/vouchers/voucher-pdf\\.ts$)' },
      to: { path: '^node_modules/pdfkit' },
    },
    {
      name: 'fake-comgate-test-only',
      comment:
        'payments plan P6: the simulator is never deployed and src/ holds no fake-aware branch. COMGATE_API_URL is the only switch.',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: '^test/mocks/fake-comgate/' },
    },
    {
      name: 'audit-log-read-side-private',
      comment:
        'centre administration design §8: the read side of the audit log is reachable only through its module, from AppModule; every domain writes through AuditModule.',
      severity: 'error',
      from: { path: '^src/(?!audit/log/|app\\.module\\.ts$)' },
      to: { path: '^src/audit/log/(?!audit-log\\.module\\.ts$)' },
    },
    {
      name: 'audit-log-pure-helpers',
      comment:
        'centre administration design §8: the categories, the change walk and the file are pure: no Nest, no Prisma, no generated client.',
      severity: 'error',
      from: { path: '^src/audit/log/(audit-changes|audit-categories|audit-log-csv)\\.ts$' },
      to: { path: '^(generated|node_modules/@nestjs|node_modules/@prisma)' },
    },
    {
      name: 'import-coverage-pure',
      comment:
        'data migration design §14: IMPORT_COVERAGE is plain data the coverage spec reads; it imports nothing of the app, the client or any package.',
      severity: 'error',
      from: { path: '^src/import/coverage\\.ts$' },
      to: { path: '^(src/|generated|node_modules/)' },
    },
    {
      name: 'import-no-mail-no-keycloak',
      comment:
        'data migration design §9, §15.5: nobody gets an e-mail because of the move and no account is created: the tool never reaches notifications, Keycloak, payments or the booking flows that send mail.',
      severity: 'error',
      from: { path: '^src/import/' },
      to: {
        path: '^src/(notifications/|apis/keycloak-admin/|payments/|booking/(bookings|cancellation|desk|watches)/)',
      },
    },
    {
      name: 'import-format-pure',
      comment:
        'data migration design §3, §15.5: the format declares every file once; it is plain data and pure functions: no Nest, no generated client, nothing outside itself.',
      severity: 'error',
      from: { path: '^src/import/format/' },
      to: { path: '^(generated|node_modules/@nestjs|src/(?!import/format/))' },
    },
    {
      name: 'import-module-leaf',
      comment:
        'data migration design §15.5, plan P17: the rest of the api never reaches the tool, except the purge entry point and the merge and erasure bindings.',
      severity: 'error',
      from: { path: '^src/(?!import/|cron/|customer-desk/merge/profile-merge\\.module\\.ts$|customer-data/)' },
      to: { path: '^src/import/' },
    },
    {
      name: 'import-not-in-api',
      comment: 'data migration design §2.1, §15.5: no route accepts an import: the app module never loads the CLI.',
      severity: 'error',
      from: { path: '^src/app\\.module\\.ts$' },
      to: { path: '^src/import/cli/' },
    },
    {
      name: 'import-platform-surface',
      comment:
        'data migration plan P6, P14: of the platform module the tool reaches only its client, the snapshot core, what is live per module (centre modules design §12) and the trial access port (trial design §7: no import into a trial, no golive), never the routes, the boot sweep or the console services.',
      severity: 'error',
      from: { path: '^src/import/' },
      to: {
        path: '^src/platform/',
        pathNot:
          '^src/platform/(db/|centres/module-live\\.(module|port|reader)\\.ts$|trials/trial-access\\.port\\.ts$|snapshots/(snapshot-core\\.module|snapshot\\.service|restore\\.service|archive|catalog|data-job\\.runner|store/filesystem\\.driver)\\.ts$)',
      },
    },
    {
      name: 'import-db-private',
      comment:
        'data migration design §4, §15.5: only the tool opens a transaction as bts_import, through its own ImportDb.',
      severity: 'error',
      from: { path: '^src/(?!import/)' },
      to: { path: '^src/import/db/' },
    },
  ],
  options: {
    doNotFollow: { path: ['node_modules', '^generated/'] },
    exclude: { path: ['^src/api/', '^dist/', '^coverage/'] },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['main', 'types', 'typings'],
      extensions: ['.ts', '.js', '.mjs', '.cjs', '.json'],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
}
