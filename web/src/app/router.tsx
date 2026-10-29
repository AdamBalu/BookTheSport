import { createBrowserRouter, Navigate } from 'react-router'

import { ProtectedRoute } from 'src/auth/ProtectedRoute'
import { Role } from 'src/auth/role.enum'
import { DemoView } from 'src/features/demo/DemoView'

import { AppLayout } from './AppLayout'
import { RouteErrorBoundary } from './RouteErrorBoundary'
import { DEMO_ROUTE, DEV_COMPONENTS_ROUTE } from './routes'

export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppLayout />,
    errorElement: <RouteErrorBoundary />,
    children: [
      { index: true, element: <Navigate to={DEMO_ROUTE} replace /> },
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
          lazy: async () => {
            const { ComponentShowcase } = await import('src/features/dev-showcase/ComponentShowcase')
            return { Component: ComponentShowcase }
          },
        },
      ]
    : []),
])
