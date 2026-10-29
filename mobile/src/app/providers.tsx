import { I18nextProvider } from 'react-i18next'
import { PaperProvider } from 'react-native-paper'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import * as Sentry from '@sentry/react-native'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'

import { AuthProvider } from 'src/auth/auth-context'
import { SnackbarHost } from 'src/common/SnackbarHost'
import { ErrorView } from 'src/components/ErrorView'
import { i18n } from 'src/i18n/i18n'
import { persistOptions } from 'src/offline/query-persister'
import { useOutboxSync } from 'src/offline/useOutboxSync'

import { PaperIcon } from './PaperIcon'
import { queryClient } from './query-client'
import { theme } from './theme'

import type { ReactNode } from 'react'

const OutboxSync = () => {
  useOutboxSync()
  return null
}

// Provider order (outermost first) is part of the convention.
export const AppProviders = ({ children }: { children: ReactNode }) => (
  <SafeAreaProvider>
    <AuthProvider>
      <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
        <PaperProvider theme={theme} settings={{ icon: PaperIcon }}>
          <I18nextProvider i18n={i18n}>
            <Sentry.ErrorBoundary fallback={<ErrorView />}>
              <OutboxSync />
              {children}
              <SnackbarHost />
            </Sentry.ErrorBoundary>
          </I18nextProvider>
        </PaperProvider>
      </PersistQueryClientProvider>
    </AuthProvider>
  </SafeAreaProvider>
)
