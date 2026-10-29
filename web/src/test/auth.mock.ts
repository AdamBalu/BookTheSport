import type { AuthContextProps } from 'react-oidc-context'
import type { Role } from 'src/auth/role.enum'

// The default test identity, mirroring the api test convention.
const TEST_USER_EMAIL = 'user@example.com'

const base64Url = (value: object) =>
  btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')

let auth: AuthContextProps

/** An authenticated user whose (unsigned) access token carries realm_access.roles, so useRoles() runs unmodified. */
export const mockAuth = (roles: Role[]) => {
  const header = base64Url({ alg: 'none', typ: 'JWT' })
  const payload = base64Url({ email: TEST_USER_EMAIL, realm_access: { roles } })
  auth = {
    isLoading: false,
    isAuthenticated: true,
    user: { access_token: `${header}.${payload}.`, profile: { email: TEST_USER_EMAIL } },
    signinRedirect: () => Promise.resolve(),
  } as unknown as AuthContextProps
}

/** Stands in for react-oidc-context's useAuth (module-mocked in setup.ts). */
export const useMockAuth = () => auth
