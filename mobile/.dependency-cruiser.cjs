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
        'Every module is imported by something. Routes, config files, type declarations, test setup, specs and platform-specific variants (.ios/.android/.native/.web: resolution follows tsc, which sees the plain file) are the exceptions. No nested quantifiers in these patterns: dependency-cruiser rejects what safe-regex flags as unsafe.',
      severity: 'error',
      from: {
        orphan: true,
        pathNot: [
          '(^|/)\\.[^/]+\\.(js|cjs|mjs|ts|cts|mts|json)$',
          '\\.d\\.ts$',
          '(^|/)tsconfig[^/]*\\.json$',
          '^app/',
          '^src/test/setup\\.ts$',
          '\\.test\\.(ts|tsx)$',
          '\\.(ios|android|native|web)\\.(ts|tsx)$',
        ],
      },
      to: {},
    },
    {
      name: 'not-to-spec',
      comment: 'Production code never imports test code.',
      severity: 'error',
      from: { path: '^(app|src)/', pathNot: ['^src/test/', '\\.test\\.(ts|tsx)$'] },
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
    // Architectural boundaries go here, one named rule per boundary (CLAUDE.md "Static analysis doctrine" 7).
  ],
  options: {
    doNotFollow: { path: ['node_modules'] },
    exclude: { path: ['node_modules', '^src/api/', '^\\.expo/', '^android/', '^ios/', '^coverage/'] },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['react-native', 'import', 'require', 'node', 'default', 'types'],
      mainFields: ['react-native', 'module', 'main', 'types', 'typings'],
      extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json'],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
}
