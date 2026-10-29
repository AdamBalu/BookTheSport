import { Injectable } from '@nestjs/common'
import { ConfigService as NestConfigService } from '@nestjs/config'

type JwtStrategyType = 'PUBLIC_KEY' | 'JWKS'

export interface SystemConfigData {
  port: number
  hostname: string
  env: string
}

export interface OAuthConfigData {
  jwtStrategy: JwtStrategyType
  audience: string
}

export interface JwksConfigData {
  issuer: string
  jwksUri: string
}

export interface LogConfigData {
  sentryDSN: string
  bodyEnabled: boolean
}

@Injectable()
export class AppConfigService {
  constructor(private readonly configService: NestConfigService) {}

  get system(): SystemConfigData {
    return {
      port: this.configService.getOrThrow<number>('PORT'),
      hostname: this.configService.getOrThrow<string>('HOSTNAME'),
      env: this.configService.getOrThrow<string>('ENV'),
    }
  }

  get oauth(): OAuthConfigData {
    return {
      jwtStrategy: this.configService.getOrThrow<JwtStrategyType>('JWT_STRATEGY'),
      audience: this.configService.getOrThrow<string>('AUDIENCE'),
    }
  }

  // Conditional on JWT_STRATEGY (schema.ts): read only by the strategy that needs them.
  get jwks(): JwksConfigData {
    return {
      issuer: this.configService.getOrThrow<string>('ISSUER'),
      jwksUri: this.configService.getOrThrow<string>('JWKS_URI'),
    }
  }

  get jwtPublicKey(): string {
    return this.configService.getOrThrow<string>('JWT_PUBLIC_KEY')
  }

  get log(): LogConfigData {
    return {
      sentryDSN: this.configService.getOrThrow<string>('LOG_SENTRY_DSN'),
      bodyEnabled: this.configService.getOrThrow<boolean>('LOG_BODY_ENABLED'),
    }
  }
  // + externalApi (external-api profile), http (outbound HTTP) and one getter per integrated external service
}
