import type { ConfigContext, ExpoConfig } from 'expo/config'

// Reads process.env at BUILD time: values come from the EAS build profile's `env` (eas.json), or from the shell
// for local dev (`npm run web` falls back to the local dev stack below). Feature code reads them via src/config/env.ts.
const LOCAL_DEV = {
  API_URL: 'http://localhost:8080',
  OIDC_AUTHORITY: 'http://localhost:8180/realms/bookthesport',
  OIDC_CLIENT_ID: 'bookthesport-mobile',
}

const nonEmpty = (value: string | undefined) => (value === '' ? undefined : value)

// EAS project @blaubalu/bookthesport (not a secret); EAS_PROJECT_ID overrides it, e.g. for a fork
const EAS_PROJECT_ID = nonEmpty(process.env.EAS_PROJECT_ID) ?? 'ec3ff5b9-7009-46d0-ae5e-59e923a6d64c'

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'BookTheSport',
  owner: 'blaubalu', // Expo account that owns the EAS project
  slug: 'bookthesport',
  scheme: 'bookthesport', // deep-link scheme — required by the OIDC redirect
  version: '0.1.0',
  orientation: 'portrait',
  userInterfaceStyle: 'light',
  ios: { bundleIdentifier: 'com.bookthesport.mobile' },
  android: { package: 'com.bookthesport.mobile' },
  web: { bundler: 'metro', output: 'single' },
  runtimeVersion: { policy: 'appVersion' },
  ...(EAS_PROJECT_ID ? { updates: { url: `https://u.expo.dev/${EAS_PROJECT_ID}` } } : {}),
  experiments: { typedRoutes: true },
  plugins: [
    // Explicit: since SDK 58 expo-router picks src/app/ as the route root when it exists — here src/app/ holds the
    // providers/theme (blueprint §3), the routes live in app/.
    ['expo-router', { root: './app' }],
    'expo-secure-store',
    'expo-web-browser',
    ['@sentry/react-native/expo', { organization: process.env.SENTRY_ORG, project: 'bookthesport-mobile' }],
  ],
  extra: {
    API_URL: process.env.API_URL ?? LOCAL_DEV.API_URL,
    OIDC_AUTHORITY: process.env.OIDC_AUTHORITY ?? LOCAL_DEV.OIDC_AUTHORITY,
    OIDC_CLIENT_ID: process.env.OIDC_CLIENT_ID ?? LOCAL_DEV.OIDC_CLIENT_ID,
    SENTRY_DSN: nonEmpty(process.env.SENTRY_DSN), // absent or '' = Sentry disabled (set it as an EAS env var per environment)
    SENTRY_ENVIRONMENT: nonEmpty(process.env.SENTRY_ENVIRONMENT),
    eas: { projectId: EAS_PROJECT_ID },
  },
})
