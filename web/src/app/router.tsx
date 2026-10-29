import { createBrowserRouter } from 'react-router'

import { ProtectedRoute } from 'src/auth/ProtectedRoute'
import { Role } from 'src/auth/role.enum'
import { FullPageSpinner } from 'src/components/FullPageSpinner'
import { DemoView } from 'src/features/demo/DemoView'

import { AppLayout } from './AppLayout'
import { IndexRedirect } from './IndexRedirect'
import { RouteErrorBoundary } from './RouteErrorBoundary'
import { DEMO_ROUTE, DEV_COMPONENTS_ROUTE } from './routes'

export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppLayout />,
    errorElement: <RouteErrorBoundary />,
    children: [
      { index: true, element: <IndexRedirect /> },
      {
        path: DEMO_ROUTE,
        element: (
          <ProtectedRoute roles={[Role.ProductsAdmin]}>
            <DemoView />
          </ProtectedRoute>
        ),
      },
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
