import { MemoryRouter } from 'react-router'
import { SnackbarProvider } from 'notistack'
import { ThemeProvider } from '@mui/material'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'

import { createAppTheme } from 'src/app/theme'
import { AxiosAuthBinder } from 'src/auth/AxiosAuthBinder'
import { Role } from 'src/auth/role.enum'
import { CurrentCentreContext } from 'src/centre/useCentre'

import { mockAuth } from './auth.mock'
import { jihCentre } from './fixtures/centre-context'

import type { ReactElement } from 'react'
import type { CentreContextDto } from 'src/api/model'

// The single test entry point; no suite builds its own provider tree.
export const renderWithProviders = (
  ui: ReactElement,
  {
    roles = [Role.TechAdmin],
    route = '/',
    centre = jihCentre,
  }: { roles?: Role[]; route?: string; centre?: CentreContextDto } = {},
) => {
  mockAuth(roles)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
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
  )
}
