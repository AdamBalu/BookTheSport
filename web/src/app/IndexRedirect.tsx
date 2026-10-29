import { Navigate, useLocation } from 'react-router'

import { DEMO_ROUTE } from './routes'

// The OIDC callback lands on "/" with ?code&state; keep them so AuthProvider can finish the sign-in after the redirect.
export const IndexRedirect = () => {
  const { search, hash } = useLocation()
  return <Navigate to={{ pathname: DEMO_ROUTE, search, hash }} replace />
}
