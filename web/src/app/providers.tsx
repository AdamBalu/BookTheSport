import { I18nextProvider } from 'react-i18next'
import { AuthProvider } from 'react-oidc-context'
import { SnackbarProvider } from 'notistack'
import { CssBaseline, ThemeProvider } from '@mui/material'
import * as Sentry from '@sentry/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { AxiosAuthBinder } from 'src/auth/AxiosAuthBinder'
import { oidcConfig } from 'src/auth/oidc'
import { ErrorView } from 'src/components/ErrorView'
import { i18n } from 'src/i18n/i18n'

import { theme } from './theme'

import type { ReactNode } from 'react'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false } },
})

// Provider order (outermost first) is part of the convention.
export const AppProviders = ({ children }: { children: ReactNode }) => (
  <AuthProvider {...oidcConfig}>
    <AxiosAuthBinder>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider theme={theme}>
          <CssBaseline />
          <SnackbarProvider>
            <I18nextProvider i18n={i18n}>
              <Sentry.ErrorBoundary fallback={<ErrorView />}>{children}</Sentry.ErrorBoundary>
            </I18nextProvider>
          </SnackbarProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </AxiosAuthBinder>
  </AuthProvider>
)
