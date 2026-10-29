export interface OidcTokenPayload {
  sub: string
  aud: string | string[]
  iss: string
  exp: number
  iat: number
  realm_access?: { roles: string[] }
  /** Authentication methods (Keycloak `oidc-amr-mapper`): `pwd`, plus `otp` after the OTP form (ADR-0017 draft). */
  amr?: string[]
  /** Seconds since the epoch of the user's actual sign-in (not the token refresh). */
  auth_time?: number
  preferred_username: string
  name: string
  given_name: string
  family_name: string
  email: string
  email_verified: boolean
  groups: string[]
  picture: string
  // + remaining standard OIDC claims
}

export interface AuthenticatedUser {
  id: string
  username: string
  name: string
  roles: string[]
  groups: string[]
  email: string
  firstname: string
  lastname: string
  image: string
  emailVerified: boolean
  amr: string[]
  authTime: Date | null
}
