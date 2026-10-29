import { makeRedirectUri, type TokenResponse } from 'expo-auth-session'

import { env } from 'src/config/env'

import type { StoredTokens } from './token-store'

// Native: bookthesport://login (the app scheme, app.config.ts). RN Web: <origin>/login. Both are registered as
// valid redirect URIs of the Keycloak client (keycloak/realm-export.json).
export const redirectUri = makeRedirectUri({ scheme: 'bookthesport', path: 'login' })

export const authRequestConfig = {
  clientId: env.OIDC_CLIENT_ID,
  redirectUri,
  scopes: ['openid', 'profile', 'email'],
  usePKCE: true,
}

/** Refresh this long before the access token expires (mirrors the api-side token cache). */
export const REFRESH_LEEWAY_MS = 60_000

export const toStoredTokens = (response: TokenResponse, previous?: StoredTokens): StoredTokens => ({
  accessToken: response.accessToken,
  refreshToken: response.refreshToken ?? previous?.refreshToken,
  idToken: response.idToken ?? previous?.idToken,
  expiresAt: (response.issuedAt + (response.expiresIn ?? 0)) * 1000,
})
