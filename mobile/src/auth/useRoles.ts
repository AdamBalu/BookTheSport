import { jwtDecode } from 'jwt-decode'

import { Role } from './role.enum'
import { useAuth } from './useAuth'

const ROLES: ReadonlySet<string> = new Set(Object.values(Role))

// useRoles.ts — Keycloak puts realm_access in the ACCESS token; decode it, never the id token
export const useRoles = (): Role[] => {
  const { accessToken } = useAuth()
  if (!accessToken) return []
  const { realm_access } = jwtDecode<{ realm_access?: { roles?: string[] } }>(accessToken)
  return (realm_access?.roles ?? []).filter((r): r is Role => ROLES.has(r))
}
