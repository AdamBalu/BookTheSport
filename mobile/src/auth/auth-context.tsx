import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  type DiscoveryDocument,
  exchangeCodeAsync,
  refreshAsync,
  useAuthRequest,
  useAutoDiscovery,
} from 'expo-auth-session'

import { bindAuth } from 'src/common/http'
import { env } from 'src/config/env'

import { authRequestConfig, redirectUri, REFRESH_LEEWAY_MS, toStoredTokens } from './oidc'
import { clearTokens, loadTokens, saveTokens, type StoredTokens } from './token-store'
import { AuthContext, type AuthState, type AuthStatus } from './useAuth'

// Ends the Keycloak SSO session server-side (RP-initiated logout via the refresh token; public client, no browser).
const endSession = async (discovery: DiscoveryDocument | null, tokens: StoredTokens | null) => {
  if (!discovery?.endSessionEndpoint || !tokens?.refreshToken) return
  const body = new URLSearchParams({ client_id: env.OIDC_CLIENT_ID, refresh_token: tokens.refreshToken })
  try {
    await fetch(discovery.endSessionEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    })
  } catch (_error) {
    // Best effort: the local tokens are cleared regardless; an unreachable IdP must not block signing out.
  }
}

// AuthProvider: signIn (PKCE flow), signOut (end-session), proactive + 401-driven refresh bound into src/common/http.
export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const discovery = useAutoDiscovery(env.OIDC_AUTHORITY)
  const [request, , promptAsync] = useAuthRequest(authRequestConfig, discovery)
  const [status, setStatus] = useState<AuthStatus>('loading')
  const [tokens, setTokens] = useState<StoredTokens | null>(null)
  const tokensRef = useRef<StoredTokens | null>(null)
  const refreshing = useRef<Promise<string | undefined> | null>(null)

  const apply = useCallback(async (next: StoredTokens | null) => {
    tokensRef.current = next
    setTokens(next)
    setStatus(next ? 'signedIn' : 'signedOut')
    await (next ? saveTokens(next) : clearTokens())
  }, [])

  useEffect(() => {
    void loadTokens().then((stored) => {
      tokensRef.current = stored
      setTokens(stored)
      setStatus(stored ? 'signedIn' : 'signedOut')
    })
  }, [])

  const refresh = useCallback((): Promise<string | undefined> => {
    const current = tokensRef.current
    if (!discovery || !current?.refreshToken) return Promise.resolve(current?.accessToken)
    // One refresh in flight at a time; concurrent requests share it.
    refreshing.current ??= refreshAsync({ clientId: env.OIDC_CLIENT_ID, refreshToken: current.refreshToken }, discovery)
      .then(async (response) => {
        const next = toStoredTokens(response, current)
        await apply(next)
        return next.accessToken
      })
      .catch(async () => {
        await apply(null) // refresh failure → sign-out
        return undefined
      })
      .finally(() => {
        refreshing.current = null
      })
    return refreshing.current
  }, [apply, discovery])

  useEffect(() => {
    bindAuth({
      getAccessToken: () => {
        const current = tokensRef.current
        if (!current) return Promise.resolve(undefined)
        if (current.expiresAt - REFRESH_LEEWAY_MS > Date.now()) return Promise.resolve(current.accessToken)
        return refresh()
      },
      refresh,
    })
  }, [refresh])

  const signIn = useCallback(async () => {
    if (!request || !discovery) return false
    const result = await promptAsync()
    if (result.type !== 'success' || request.codeVerifier === undefined) return false
    try {
      const response = await exchangeCodeAsync(
        {
          clientId: env.OIDC_CLIENT_ID,
          code: result.params.code ?? '',
          redirectUri,
          extraParams: { code_verifier: request.codeVerifier },
        },
        discovery,
      )
      await apply(toStoredTokens(response))
      return true
    } catch (_error) {
      return false // surfaced by the login screen as a snackbar
    }
  }, [apply, discovery, promptAsync, request])

  const signOut = useCallback(async () => {
    await endSession(discovery, tokensRef.current)
    await apply(null)
  }, [apply, discovery])

  const value = useMemo<AuthState>(
    () => ({ status, accessToken: tokens?.accessToken, signIn, signOut }),
    [signIn, signOut, status, tokens],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
