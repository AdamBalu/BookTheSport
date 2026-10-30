import { createBrowserRouter, Navigate } from 'react-router'

import { RouteErrorBoundary } from 'src/app/RouteErrorBoundary'
import { setSignInNavigator } from 'src/auth/oidc'
import { RequireSignIn } from 'src/auth/RequireSignIn'
import { NotFoundView } from 'src/components/NotFoundView'
import { CentresView } from 'src/features/platform-centres/CentresView'
import { MySupportRequestsView } from 'src/features/platform-centres/MySupportRequestsView'

import { PlatformLayout } from './PlatformLayout'
import { PLATFORM_CENTRES_ROUTE, PLATFORM_HOME_ROUTE, PLATFORM_SUPPORT_REQUESTS_ROUTE } from './platformRoutes'
import { RequirePlatformAdmin } from './RequirePlatformAdmin'

export const platformRouter = createBrowserRouter([
  {
    path: PLATFORM_HOME_ROUTE,
    element: (
      <RequireSignIn>
        <RequirePlatformAdmin>
          <PlatformLayout />
        </RequirePlatformAdmin>
      </RequireSignIn>
    ),
    errorElement: <RouteErrorBoundary />,
    children: [
      { index: true, element: <Navigate to={PLATFORM_CENTRES_ROUTE} replace /> },
      { path: PLATFORM_CENTRES_ROUTE, element: <CentresView /> },
      { path: PLATFORM_SUPPORT_REQUESTS_ROUTE, element: <MySupportRequestsView /> },
    ],
  },
  { path: '*', element: <NotFoundView />, errorElement: <RouteErrorBoundary /> },
])

setSignInNavigator((to) => {
  void platformRouter.navigate(to, { replace: true })
})
