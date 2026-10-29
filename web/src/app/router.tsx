import { createBrowserRouter, Outlet } from 'react-router'

import { setSignInNavigator } from 'src/auth/oidc'
import { RequireProfile } from 'src/auth/RequireProfile'
import { RequireSignIn } from 'src/auth/RequireSignIn'
import { RequireStaff } from 'src/auth/RequireStaff'
import { FullPageSpinner } from 'src/components/FullPageSpinner'
import { NotFoundView } from 'src/components/NotFoundView'
import { ProfileCompleteView } from 'src/features/account/ProfileCompleteView'
import { ProfileView } from 'src/features/account/ProfileView'
import { StaffView } from 'src/features/staff/StaffView'

import { CustomerLayout } from './CustomerLayout'
import { IndexRedirect } from './IndexRedirect'
import { RouteErrorBoundary } from './RouteErrorBoundary'
import { ADMIN_STAFF_ROUTE, DEV_COMPONENTS_ROUTE, PROFILE_COMPLETE_ROUTE, PROFILE_ROUTE } from './routes'
import { StaffLayout } from './StaffLayout'

export const router = createBrowserRouter([
  {
    path: '/',
    element: <Outlet />,
    errorElement: <RouteErrorBoundary />,
    children: [
      {
        index: true,
        element: (
          <RequireSignIn>
            <IndexRedirect />
          </RequireSignIn>
        ),
      },
      {
        element: (
          <RequireSignIn>
            <CustomerLayout />
          </RequireSignIn>
        ),
        children: [
          {
            path: PROFILE_ROUTE,
            element: (
              <RequireProfile>
                <ProfileView />
              </RequireProfile>
            ),
          },
          { path: PROFILE_COMPLETE_ROUTE, element: <ProfileCompleteView /> },
        ],
      },
      {
        element: (
          <RequireSignIn>
            <RequireStaff minRole="centre_admin">
              <StaffLayout />
            </RequireStaff>
          </RequireSignIn>
        ),
        children: [{ path: ADMIN_STAFF_ROUTE, element: <StaffView /> }],
      },
      { path: '*', element: <NotFoundView /> },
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

setSignInNavigator((to) => {
  void router.navigate(to, { replace: true })
})
