import { useSyncExternalStore } from 'react'

import type { AuthContextProps } from 'react-oidc-context'

// The default test identity, mirroring the api test convention.
const TEST_USER_SUBJECT = '00000000-0000-4000-8000-000000000101'
const TEST_USER_EMAIL = 'test-customer@example.com'

let auth: AuthContextProps
const listeners = new Set<() => void>()

const update = (change: Partial<AuthContextProps>) => {
  auth = { ...auth, ...change }
  listeners.forEach((listener) => {
    listener()
  })
}

/** A signed-in user (or a guest) for react-oidc-context's useAuth; returns the redirect and session spies. */
export const mockAuth = (signedIn: boolean, error?: Error, redirectFails = false) => {
  const spies = {
    signinRedirect: vi.fn(() => (redirectFails ? Promise.reject(new Error('unreachable')) : Promise.resolve())),
    signoutRedirect: vi.fn(() => Promise.resolve()),
    // Like react-oidc-context: a failed silent sign-in resolves null and records the error.
    signinSilent: vi.fn((): Promise<{ access_token: string } | null> => {
      update({
        error: { name: 'Error', message: 'invalid_grant', source: 'signinSilent' } as AuthContextProps['error'],
      })
      return Promise.resolve(null)
    }),
    removeUser: vi.fn(() => {
      update({ isAuthenticated: false, user: null })
      return Promise.resolve()
    }),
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

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Stands in for react-oidc-context's useAuth (module-mocked in setup.ts). */
export const useMockAuth = () => useSyncExternalStore(subscribe, () => auth)
