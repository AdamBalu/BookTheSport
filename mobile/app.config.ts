import type { ConfigContext, ExpoConfig } from 'expo/config'

// Reads process.env at BUILD time: values come from the EAS build profile's `env` (eas.json), or from the shell
// for local dev (`npm run web` falls back to the local dev stack below). Feature code reads them via src/config/env.ts.
const LOCAL_DEV = {
  API_URL: 'http://localhost:8080',
  OIDC_AUTHORITY: 'http://localhost:8180/realms/bookthesport',
  OIDC_CLIENT_ID: 'bookthesport-mobile',
}

const nonEmpty = (value: string | undefined) => (value === '' ? undefined : value)

const EAS_PROJECT_ID = nonEmpty(process.env.EAS_PROJECT_ID)

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'BookTheSport',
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
    SENTRY_DSN: nonEmpty(process.env.SENTRY_DSN), // absent or '' (the eas.json placeholder) = Sentry disabled
    SENTRY_ENVIRONMENT: nonEmpty(process.env.SENTRY_ENVIRONMENT),
    eas: { projectId: EAS_PROJECT_ID },
  },
})
