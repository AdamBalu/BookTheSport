import type { Role } from 'src/auth/role.enum'
import type { AuthState } from 'src/auth/useAuth'

// The default test identity, mirroring the api test convention.
const TEST_USER_EMAIL = 'user@example.com'

const base64Url = (value: object) =>
  btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')

/** A signed-in state whose (unsigned) access token carries realm_access.roles, so useRoles() runs unmodified. */
export const mockAuth = (roles: Role[]): AuthState => {
  const header = base64Url({ alg: 'none', typ: 'JWT' })
  const payload = base64Url({ email: TEST_USER_EMAIL, realm_access: { roles } })
  return {
    status: 'signedIn',
    accessToken: `${header}.${payload}.`,
    signIn: () => Promise.resolve(true),
    signOut: () => Promise.resolve(),
  }
}
