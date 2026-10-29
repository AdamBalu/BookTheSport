import type { AuthContextProps } from 'react-oidc-context'

// The default test identity, mirroring the api test convention.
const TEST_USER_SUBJECT = '00000000-0000-4000-8000-000000000101'
const TEST_USER_EMAIL = 'test-customer@example.com'

let auth: AuthContextProps

/** A signed-in user (or a guest) for react-oidc-context's useAuth; returns the redirect spies. */
export const mockAuth = (signedIn: boolean, error?: Error, redirectFails = false) => {
  const spies = {
    signinRedirect: vi.fn(() => (redirectFails ? Promise.reject(new Error('unreachable')) : Promise.resolve())),
    signoutRedirect: vi.fn(() => Promise.resolve()),
  }
  auth = {
    isLoading: false,
    isAuthenticated: signedIn,
    error,
    user: signedIn
      ? { access_token: 'test-access-token', profile: { sub: TEST_USER_SUBJECT, email: TEST_USER_EMAIL } }
      : null,
    ...spies,
  } as unknown as AuthContextProps
  return spies
}

/** Stands in for react-oidc-context's useAuth (module-mocked in setup.ts). */
export const useMockAuth = () => auth
