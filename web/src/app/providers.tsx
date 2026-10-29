import { I18nextProvider } from 'react-i18next'
import { AuthProvider } from 'react-oidc-context'
import { SnackbarProvider } from 'notistack'
import { CssBaseline, ThemeProvider } from '@mui/material'
import * as Sentry from '@sentry/react'
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { AxiosAuthBinder } from 'src/auth/AxiosAuthBinder'
import { oidcConfig } from 'src/auth/oidc'
import { flagTwoFactorRequired } from 'src/auth/twoFactor'
import { ApplyCentreLookContext, CurrentCentreContext } from 'src/centre/useCentre'
import { ErrorView } from 'src/components/ErrorView'

import type { Theme } from '@mui/material/styles'
import type { i18n as I18n } from 'i18next'
import type { ReactNode } from 'react'
import type { CentreContextDto, CentreLookDto } from 'src/api/model'

const queryClient = new QueryClient({
  // A 403 TWO_FACTOR_REQUIRED anywhere switches the staff screens to the re-sign-in view (design §8).
  queryCache: new QueryCache({ onError: flagTwoFactorRequired }),
  mutationCache: new MutationCache({ onError: flagTwoFactorRequired }),
  defaultOptions: { queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false } },
})

type BootInstances = { theme: Theme; i18n: I18n }

// The shell without auth or data: enough to show a full-page view when no centre resolved.
export const ShellProviders = ({ theme, i18n, children }: BootInstances & { children: ReactNode }) => (
  <ThemeProvider theme={theme}>
    <CssBaseline />
    <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
  </ThemeProvider>
)

// Provider order (outermost first) is part of the convention.
export const AppProviders = ({
  theme,
  i18n,
  centre,
  applyLook,
  children,
}: BootInstances & { centre: CentreContextDto; applyLook: (look: CentreLookDto) => void; children: ReactNode }) => (
  <AuthProvider {...oidcConfig}>
    <AxiosAuthBinder>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider theme={theme}>
          <CssBaseline />
          <SnackbarProvider>
            <I18nextProvider i18n={i18n}>
              <CurrentCentreContext value={centre}>
                <ApplyCentreLookContext value={applyLook}>
                  <Sentry.ErrorBoundary fallback={<ErrorView />}>{children}</Sentry.ErrorBoundary>
                </ApplyCentreLookContext>
              </CurrentCentreContext>
            </I18nextProvider>
          </SnackbarProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </AxiosAuthBinder>
  </AuthProvider>
)
