import { useAuth } from 'react-oidc-context'

import { ForbiddenView } from 'src/components/ForbiddenView'
import { FullPageSpinner } from 'src/components/FullPageSpinner'

import { useRoles } from './useRoles'

import type { Role } from './role.enum'
import type { ReactNode } from 'react'

// ProtectedRoute.tsx — ANY-of semantics, mirroring the api RolesGuard
export const ProtectedRoute = ({ roles, children }: { roles: Role[]; children: ReactNode }) => {
  const auth = useAuth()
  const userRoles = useRoles()
  if (auth.isLoading) return <FullPageSpinner />
  if (!auth.isAuthenticated) {
    void auth.signinRedirect({ state: { returnTo: window.location.pathname } })
    return <FullPageSpinner />
  }
  if (roles.length > 0 && !roles.some((r) => userRoles.includes(r))) return <ForbiddenView />
  return <>{children}</>
}
