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
        'Every module is imported by something. Entries, config files, type declarations, test setup and specs are the exceptions. No nested quantifiers in these patterns: dependency-cruiser rejects what safe-regex flags as unsafe.',
      severity: 'error',
      from: {
        orphan: true,
        pathNot: [
          '(^|/)\\.[^/]+\\.(js|cjs|mjs|ts|cts|mts|json)$',
          '\\.d\\.ts$',
          '(^|/)tsconfig[^/]*\\.json$',
          '^src/main\\.tsx$',
          '^src/test/setup\\.ts$',
          '\\.test\\.(ts|tsx)$',
        ],
      },
      to: {},
    },
    {
      name: 'not-to-spec',
      comment: 'Production code never imports test code.',
      severity: 'error',
      from: { path: '^src/', pathNot: ['^src/test/', '\\.test\\.(ts|tsx)$'] },
      to: { path: ['\\.test\\.(ts|tsx)$', '^src/test/'] },
    },
    {
      name: 'no-cross-workspace-source-imports',
      comment:
        'Workspaces talk over HTTP and the generated client only. Never a relative import into a sibling workspace.',
      severity: 'error',
      from: {},
      to: { path: '(^|/)\\.\\./(api|web|mobile|e2e)/' },
    },
    {
      name: 'components-not-to-features',
      comment: 'Shared components are feature-agnostic: src/components never imports a feature folder.',
      severity: 'error',
      from: { path: '^src/components/' },
      to: { path: '^src/features/' },
    },
    // Architectural boundaries go here, one named rule per boundary (CLAUDE.md "Static analysis doctrine" 7):
    {
      name: 'features-not-to-each-other',
      comment:
        'ADR-0007: a feature folder never imports another feature folder; shared code lives in components/ or common/.',
      severity: 'error',
      from: { path: '^src/features/([^/]+)/' },
      to: { path: '^src/features/(?!$1/)[^/]+/' },
    },
    {
      name: 'auth-not-to-features',
      comment: 'accounts-sign-in design §8: the auth guards and hooks serve every feature and never depend on one.',
      severity: 'error',
      from: { path: '^src/auth/' },
      to: { path: '^src/features/' },
    },
    {
      name: 'platform-console-no-centre',
      comment:
        'platform-administration design §9: the platform console runs without a centre; it never imports the centre boot, a centre feature or a component that reads the centre.',
      severity: 'error',
      from: { path: '^src/(platform|features/platform-)' },
      to: {
        path: [
          '^src/(centre|features/(?!platform-))',
          '^src/components/(CentreLogo|CentreLogoMark|TermsVersion)\\.tsx$',
        ],
      },
    },
    {
      name: 'centre-app-no-platform-console',
      comment: 'platform-administration design §9: the centre app never imports the platform console.',
      severity: 'error',
      from: { path: '^src/(?!platform/|features/platform-|main\\.tsx$)' },
      to: { path: '^src/(platform|features/platform-)' },
    },
  ],
  options: {
    doNotFollow: { path: ['node_modules'] },
    exclude: { path: ['node_modules', '^src/api/', '^dist/', '^coverage/'] },
    tsConfig: { fileName: 'tsconfig.app.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types', 'browser'],
      mainFields: ['module', 'main', 'types', 'typings'],
      extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json'],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
}
