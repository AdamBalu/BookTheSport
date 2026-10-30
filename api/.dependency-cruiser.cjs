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
          '^prisma\\.config\\.ts$',
          '^prisma/seed/index\\.ts$',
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
        'platform-foundation design: the cross-cutting core (tenancy, throttling, prisma, auth, config, logging, common, utils) never depends on a domain module; domain modules depend on the core.',
      severity: 'error',
      from: { path: '^src/(tenancy|throttling|prisma|auth|config|logging|common|utils)/' },
      to: {
        path: '^src/',
        pathNot: '^src/(tenancy|throttling|prisma|auth|config|logging|common|utils|health|api|apis)/',
      },
    },
    {
      name: 'keycloak-admin-only-from-staff',
      comment:
        'accounts-sign-in design §10 (ADR-0017 draft): only the staff module talks to the Keycloak admin API; it holds a platform-admin-equivalent service account (risk R3). The identity mirror has its own, narrower rule below.',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/(staff|identity|apis/keycloak-admin)/' },
      to: { path: '^src/apis/keycloak-admin/' },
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
        'platform-administration design §3 (ADR-0031 draft): the bts_platform client (BYPASSRLS) and PlatformDb are reachable from the platform module only.',
      severity: 'error',
      from: { path: '^src/(?!platform/)' },
      to: { path: '^src/platform/db/' },
    },
    {
      name: 'platform-module-leaf',
      comment:
        'platform-administration design §3: the platform module is a leaf; outside src/platform/ only AppModule and cron jobs import it.',
      severity: 'error',
      from: { path: '^src/(?!platform/|app\\.module\\.ts$|cron/)' },
      to: { path: '^src/platform/' },
    },
    {
      name: 'snapshot-store-private',
      comment:
        'platform-administration design §3 (ADR-0034 draft): only SnapshotService and the store itself touch the encrypted snapshot store.',
      severity: 'error',
      from: { path: '^src/(?!platform/snapshots/snapshot\\.service\\.ts$|platform/snapshots/store/)' },
      to: { path: '^src/platform/snapshots/store/' },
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
        'resources-opening-hours design §7: outside src/catalogue/ only the module, the availability service and types, the closure-impact port and its binding module, and (pricing design §6, ADR-0044 draft) the local-time conversions are reachable (AppModule imports the module).',
      severity: 'error',
      from: { path: '^src/(?!catalogue/|app\\.module\\.ts$)' },
      to: {
        path: '^src/catalogue/(?!(catalogue\\.module|availability/(availability\\.(service|types)|local-time)|closures/closure-impact\\.(port|module))\\.ts$)',
      },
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
        'pricing design §6 (ADR-0040 draft): the quote engine is pure: no Nest, no Prisma, no generated client, nothing outside src/pricing/engine/ but the catalogue local-time conversions. Its service loads the inputs.',
      severity: 'error',
      from: { path: '^src/pricing/engine/' },
      to: {
        path: '^(src/(?!pricing/engine/|catalogue/availability/local-time\\.ts$)|generated|node_modules/@nestjs|node_modules/@prisma)',
      },
    },
    {
      name: 'pricing-public-surface',
      comment:
        'pricing design §6: outside src/pricing/ only the module, the quote service, the engine types and money helpers, the validity rule and the default group are reachable (AppModule imports the module).',
      severity: 'error',
      from: { path: '^src/(?!pricing/|app\\.module\\.ts$)' },
      to: {
        path: '^src/pricing/(?!(pricing\\.module|quotes/pricing-quote\\.service|engine/(pricing\\.types|money)|customer-groups/(group-validity|default-group))\\.ts$)',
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
      name: 'booking-public-surface',
      comment:
        'customer-booking design §8: outside src/booking/ only the module, the closure-impact binding, the cron module and task, and the default booking rules (for PlatformCentresService.create and the seed) are reachable; AppModule, cron jobs and the closure-impact binding module import them.',
      severity: 'error',
      from: {
        path: '^src/(?!booking/|app\\.module\\.ts$|cron/|catalogue/closures/closure-impact\\.module\\.ts$|platform/centres/platform-centres\\.service\\.ts$)',
      },
      to: {
        path: '^src/booking/(?!(booking\\.module|closure-impact/booking-closure-impact|cron/(booking-cron\\.module|booking-holds-expire\\.task)|rules/default-booking-rules)\\.ts$)',
      },
    },
    {
      name: 'sales-public-surface',
      comment:
        'customer-booking design §8 (ADR draft B): outside src/sales/ only the module, OrdersService and the settlement port and its module are reachable (AppModule imports the module).',
      severity: 'error',
      from: { path: '^src/(?!sales/|app\\.module\\.ts$)' },
      to: {
        path: '^src/sales/(?!(sales\\.module|orders/orders\\.service|settlement/settlement\\.(port|module))\\.ts$)',
      },
    },
    {
      name: 'sales-not-to-booking',
      comment:
        'customer-booking design §8 (ADR draft B): sales never depends on booking code; the interim settlement reads booking tables through Prisma only.',
      severity: 'error',
      from: { path: '^src/sales/' },
      to: { path: '^src/booking/' },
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
