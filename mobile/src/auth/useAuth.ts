import { createContext, useContext } from 'react'

export type AuthStatus = 'loading' | 'signedOut' | 'signedIn'

export type AuthState = {
  status: AuthStatus
  accessToken: string | undefined
  /** Starts the Authorization Code + PKCE flow; resolves false when it was cancelled or failed. */
  signIn: () => Promise<boolean>
  signOut: () => Promise<void>
}

export const AuthContext = createContext<AuthState | null>(null)

export const useAuth = (): AuthState => {
  const auth = useContext(AuthContext)
  if (auth === null) throw new Error('useAuth must be used inside <AuthProvider>')
  return auth
}
