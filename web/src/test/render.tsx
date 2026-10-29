import { MemoryRouter } from 'react-router'
import { SnackbarProvider } from 'notistack'
import { ThemeProvider } from '@mui/material'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'

import { createAppTheme } from 'src/app/theme'
import { AxiosAuthBinder } from 'src/auth/AxiosAuthBinder'
import { CurrentCentreContext } from 'src/centre/useCentre'

import { mockAuth } from './auth.mock'
import { jihCentre } from './fixtures/centre-context'

import type { ReactElement } from 'react'
import type { CentreContextDto } from 'src/api/model'

// The single test entry point; no suite builds its own provider tree. Who the user is comes from the /me handler.
export const renderWithProviders = (
  ui: ReactElement,
  {
    signedIn = true,
    authError,
    redirectFails = false,
    route = '/',
    centre = jihCentre,
  }: { signedIn?: boolean; authError?: Error; redirectFails?: boolean; route?: string; centre?: CentreContextDto } = {},
) => {
  const auth = mockAuth(signedIn, authError, redirectFails)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return {
    auth,
    queryClient,
    ...render(
      <AxiosAuthBinder>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider theme={createAppTheme(centre.brand)}>
            <SnackbarProvider>
              <CurrentCentreContext value={centre}>
                <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
              </CurrentCentreContext>
            </SnackbarProvider>
          </ThemeProvider>
        </QueryClientProvider>
      </AxiosAuthBinder>,
    ),
  }
}
