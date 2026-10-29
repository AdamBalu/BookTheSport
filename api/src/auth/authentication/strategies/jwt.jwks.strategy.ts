import { Injectable } from '@nestjs/common'
import { passportJwtSecret } from 'jwks-rsa'
import { ExtractJwt } from 'passport-jwt'

import { AppConfigService } from '../../../config/app-config.service'
import { CustomLogger } from '../../../logging/logger.service'
import { AuthenticatedUser, OidcTokenPayload } from '../jwt.types'
import { JwtStrategy, RS256 } from './jwt.strategy'

@Injectable()
export class JwtJwksStrategy extends JwtStrategy {
  constructor(
    logger: CustomLogger,
    private readonly appConfigService: AppConfigService,
  ) {
    const { issuer, jwksUri } = appConfigService.jwks
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      issuer,
      algorithms: [RS256],
      secretOrKeyProvider: passportJwtSecret({
        cache: true,
        rateLimit: true,
        jwksRequestsPerMinute: 5,
        jwksUri,
        handleSigningKeyError: (error, callback) => {
          logger.errorWithCapture({ message: 'JWKS signing key lookup failed', code: 'JWKS_SIGNING_KEY' }, error)
          callback(error)
        },
      }),
    })
    logger.log('JwtJwksStrategy is used.')
  }

  override validate(payload: OidcTokenPayload): AuthenticatedUser {
    this.checkAudience(this.appConfigService.oauth.audience, payload)
    return super.validate(payload)
  }
}
