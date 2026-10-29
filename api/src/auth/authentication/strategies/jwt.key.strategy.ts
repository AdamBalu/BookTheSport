import { Injectable } from '@nestjs/common'
import { ExtractJwt } from 'passport-jwt'

import { AppConfigService } from '../../../config/app-config.service'
import { CustomLogger } from '../../../logging/logger.service'
import { AuthenticatedUser, OidcTokenPayload } from '../jwt.types'
import { JwtStrategy, RS256 } from './jwt.strategy'

@Injectable()
export class JwtKeyStrategy extends JwtStrategy {
  constructor(
    logger: CustomLogger,
    private readonly appConfigService: AppConfigService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: appConfigService.jwtPublicKey,
      algorithms: [RS256],
    })
    logger.log('JwtKeyStrategy is used.')
  }

  override validate(payload: OidcTokenPayload): AuthenticatedUser {
    this.checkAudience(this.appConfigService.oauth.audience, payload)
    return super.validate(payload)
  }
}
