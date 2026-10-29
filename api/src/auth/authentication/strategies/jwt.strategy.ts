import { UnauthorizedException } from '@nestjs/common'
import { PassportStrategy } from '@nestjs/passport'
import { Strategy } from 'passport-jwt'

import { AuthenticatedUser, OidcTokenPayload } from '../jwt.types'

export const RS256 = 'RS256'

export abstract class JwtStrategy extends PassportStrategy(Strategy) {
  public validate(payload: OidcTokenPayload): AuthenticatedUser {
    return {
      id: payload.sub,
      username: payload.preferred_username,
      name: payload.name,
      roles: Array.isArray(payload.realm_access?.roles) ? payload.realm_access.roles : [],
      // Keycloak always sends it for this realm; a token without one gets '', and nothing syncs or claims on ''.
      email: typeof payload.email === 'string' ? payload.email : '',
      firstname: payload.given_name,
      lastname: payload.family_name,
      groups: payload.groups,
      image: payload.picture,
      emailVerified: payload.email_verified,
      amr: Array.isArray(payload.amr) ? payload.amr : [],
      authTime: typeof payload.auth_time === 'number' ? new Date(payload.auth_time * 1_000) : null,
    }
  }

  protected checkAudience(audience: string, payload: OidcTokenPayload): void {
    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud]
    if (!audiences.includes(audience)) {
      throw new UnauthorizedException('Invalid audience.')
    }
  }
}
