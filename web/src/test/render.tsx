import { createMemoryRouter, createRoutesFromElements, type InitialEntry, MemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { ThemeProvider } from '@mui/material'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'

import { createAppTheme } from 'src/app/theme'
import { ToastProvider } from 'src/app/ToastProvider'
import { AxiosAuthBinder } from 'src/auth/AxiosAuthBinder'
import { CurrentCentreContext } from 'src/centre/useCentre'

import { mockAuth } from './auth.mock'
import { jihCentre } from './fixtures/centre-context'

import type { ReactElement } from 'react'
import type { CentreContextDto } from 'src/api/model'

// The single test entry point; no suite builds its own provider tree. Who the user is comes from the /me handler.
// With `dataRouter`, `ui` is the `<Route>` elements of a router like the app's, which commits and flushes as the app does.
export const renderWithProviders = (
  ui: ReactElement,
  {
    signedIn = true,
    authError,
    redirectFails = false,
    route = '/',
    centre = jihCentre,
    dataRouter = false,
  }: {
    signedIn?: boolean
    authError?: Error
    redirectFails?: boolean
    route?: InitialEntry
    centre?: CentreContextDto
    dataRouter?: boolean
  } = {},
) => {
  const auth = mockAuth(signedIn, authError, redirectFails)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return {
    auth,
    queryClient,
    ...render(
      <AxiosAuthBinder>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider theme={createAppTheme(centre.look)}>
            <ToastProvider>
              <CurrentCentreContext value={centre}>
                {dataRouter ? (
                  <RouterProvider
                    router={createMemoryRouter(createRoutesFromElements(ui), { initialEntries: [route] })}
                  />
                ) : (
                  <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
                )}
              </CurrentCentreContext>
            </ToastProvider>
          </ThemeProvider>
        </QueryClientProvider>
      </AxiosAuthBinder>,
    ),
  }
}
