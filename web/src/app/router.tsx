import { createBrowserRouter } from 'react-router'

import { ProtectedRoute } from 'src/auth/ProtectedRoute'
import { FullPageSpinner } from 'src/components/FullPageSpinner'

import { AppLayout } from './AppLayout'
import { IndexRedirect } from './IndexRedirect'
import { RouteErrorBoundary } from './RouteErrorBoundary'
import { DEV_COMPONENTS_ROUTE, HOME_ROUTE } from './routes'

export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppLayout />,
    errorElement: <RouteErrorBoundary />,
    children: [
      { index: true, element: <IndexRedirect /> },
      // Signed-in landing: the layout alone shows the centre; the account and staff screens replace it.
      { path: HOME_ROUTE, element: <ProtectedRoute roles={[]}>{null}</ProtectedRoute> },
    ],
  },
  ...(import.meta.env.DEV
    ? [
        {
          path: DEV_COMPONENTS_ROUTE,
          errorElement: <RouteErrorBoundary />,
          hydrateFallbackElement: <FullPageSpinner />,
          lazy: async () => {
            const { ComponentShowcase } = await import('src/features/dev-showcase/ComponentShowcase')
            return { Component: ComponentShowcase }
          },
        },
      ]
    : []),
])
