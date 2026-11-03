import { defineConfig, devices } from '@playwright/test'

// Runs against the real local stack (CLAUDE.md "QA / E2E verification doctrine"): docker compose (PostgreSQL +
// Keycloak realm), migrated and seeded api, and the web dev server whose /api proxy points at that api. Nothing is
// started or mocked here. The centre hosts <slug>.localhost:<port> must be in the realm's redirect URIs (5173, 4173).
//
// E2E_WEB_PORT             web dev server port (default 5173)
// E2E_BROWSER_CHANNEL      optional installed browser instead of the bundled Chromium (e.g. "chrome")
// E2E_HOST_RESOLVER_RULES  optional Chromium --host-resolver-rules, e.g. "MAP *localhost 127.0.0.1" when another
//                          process holds the same port on ::1
// E2E_WEB_ADDRESS          optional address Node's api requests use for the web dev server (default localhost), the
//                          address the host-resolver rules map to
const hostResolverRules = process.env.E2E_HOST_RESOLVER_RULES
const channel = process.env.E2E_BROWSER_CHANNEL

export default defineConfig({
  testDir: './web/specs',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  // One worker: Keycloak's brute-force detection refuses a second sign-in of the same account within the same second
  // (`user_temporarily_disabled`, locked for minimumQuickLoginWaitSeconds), and the specs share the seeded test users.
  // It also keeps the api's per-centre rate limit out of reach.
  workers: 1,
  reporter: [['list']],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    // A stalled step fails at that step, not at the end of a long test's budget (up to 420 s). In the recent runs' traces
    // the slowest passing navigation took about 1.5 s and the slowest passing click about 1.2 s.
    navigationTimeout: 45_000,
    actionTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'cs-CZ',
    timezoneId: 'Europe/Prague',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(channel ? { channel } : {}),
        launchOptions: hostResolverRules ? { args: [`--host-resolver-rules=${hostResolverRules}`] } : {},
      },
    },
  ],
})
