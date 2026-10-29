import { Slot } from 'expo-router'
import { maybeCompleteAuthSession } from 'expo-web-browser'
import * as Sentry from '@sentry/react-native'

import { AppProviders } from 'src/app/providers'
import { env } from 'src/config/env'
import { bindOnlineManager } from 'src/offline/network'

// Before anything renders: Sentry (disabled without a DSN — local dev), NetInfo → TanStack online state,
// and on RN Web the OIDC popup hands its result back to the opener and closes.
if (env.SENTRY_DSN) {
  Sentry.init({ dsn: env.SENTRY_DSN, environment: env.SENTRY_ENVIRONMENT, tracesSampleRate: 0.1 })
}
bindOnlineManager()
maybeCompleteAuthSession()

const RootLayout = () => (
  <AppProviders>
    <Slot />
  </AppProviders>
)

export default RootLayout
