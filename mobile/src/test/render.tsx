import { PaperProvider } from 'react-native-paper'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react-native'

import { PaperIcon } from 'src/app/PaperIcon'
import { theme } from 'src/app/theme'
import { Role } from 'src/auth/role.enum'
import { AuthContext } from 'src/auth/useAuth'
import { bindAuth } from 'src/common/http'
import { useSnackbarStore } from 'src/common/snackbar.store'
import { SnackbarHost } from 'src/common/SnackbarHost'
import { getOutboxEntries, useOutboxStore } from 'src/offline/outbox'

import { mockAuth } from './auth.mock'

import type { ReactElement } from 'react'

const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }

// The single test entry point; no suite builds its own provider tree. Seeds the auth context and binds its token
// into the shared http instance — without it no request carries the Authorization header and every scenario
// handler answers 401. QueryClient: retry off, no persistence.
export const renderWithProviders = (ui: ReactElement, { roles = [Role.TechAdmin] }: { roles?: Role[] } = {}) => {
  const auth = mockAuth(roles)
  bindAuth({ getAccessToken: () => Promise.resolve(auth.accessToken), refresh: () => Promise.resolve(undefined) })
  useSnackbarStore.getState().hide()
  useOutboxStore.setState({ size: getOutboxEntries().length })
  // gcTime Infinity: no garbage-collection timers, which would otherwise keep Jest alive for 5 minutes after the run.
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } },
  })
  return render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <AuthContext.Provider value={auth}>
        <QueryClientProvider client={queryClient}>
          <PaperProvider theme={theme} settings={{ icon: PaperIcon }}>
            {ui}
            <SnackbarHost />
          </PaperProvider>
        </QueryClientProvider>
      </AuthContext.Provider>
    </SafeAreaProvider>,
  )
}
