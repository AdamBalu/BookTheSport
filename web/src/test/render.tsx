import { MemoryRouter } from 'react-router'
import { SnackbarProvider } from 'notistack'
import { ThemeProvider } from '@mui/material'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'

import { theme } from 'src/app/theme'
import { AxiosAuthBinder } from 'src/auth/AxiosAuthBinder'
import { Role } from 'src/auth/role.enum'

import { mockAuth } from './auth.mock'

import type { ReactElement } from 'react'

// The single test entry point; no suite builds its own provider tree.
export const renderWithProviders = (
  ui: ReactElement,
  { roles = [Role.TechAdmin], route = '/' }: { roles?: Role[]; route?: string } = {},
) => {
  mockAuth(roles)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <AxiosAuthBinder>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider theme={theme}>
          <SnackbarProvider>
            <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
          </SnackbarProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </AxiosAuthBinder>,
  )
}
