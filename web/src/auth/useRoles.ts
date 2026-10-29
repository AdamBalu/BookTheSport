import { useAuth } from 'react-oidc-context'
import { jwtDecode } from 'jwt-decode'

import { Role } from './role.enum'

// Widened to string[] so the guard needs no enum assertion (typescript-eslint no-unsafe-enum-assignment).
const KNOWN_ROLES: readonly string[] = Object.values(Role)

// useRoles.ts — Keycloak puts realm_access in the ACCESS token; decode it, never user.profile
export const useRoles = (): Role[] => {
  const auth = useAuth()
  if (!auth.user?.access_token) return []
  const { realm_access } = jwtDecode<{ realm_access?: { roles?: string[] } }>(auth.user.access_token)
  return (realm_access?.roles ?? []).filter((r): r is Role => KNOWN_ROLES.includes(r))
}
