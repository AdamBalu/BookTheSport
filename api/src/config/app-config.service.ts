import { Injectable } from '@nestjs/common'
import { ConfigService as NestConfigService } from '@nestjs/config'

import { paymentKeyEntries } from '../utils/key-list.utils'
import { TURNSTILE_TESTING_SECRETS } from './schema'

type JwtStrategyType = 'PUBLIC_KEY' | 'JWKS'

export interface SystemConfigData {
  port: number
  host: string
  env: string
}

export interface TenancyConfigData {
  centreBaseDomains: string[]
  pathPrefixEnabled: boolean
  /** Passed as-is to Express `trust proxy`: a hop count or proxy addresses. */
  trustProxy: number | string
}

export interface RateLimitConfigData {
  clientPerMinute: number
  centrePerMinute: number
  missPerMinute: number
  platformPerMinute: number
  /** `POST /trials` (trial design §2.5). */
  trialPerMinute: number
}

export interface OAuthConfigData {
  jwtStrategy: JwtStrategyType
  audience: string
}

export interface JwksConfigData {
  issuer: string
  jwksUri: string
}

export interface HttpConfigData {
  timeout: number
  maxRedirects: number
}

export interface KeycloakAdminConfigData {
  /** Without a trailing slash, e.g. `http://localhost:8180`. */
  baseUrl: string
  realm: string
  clientId: string
  clientSecret: string
  webClientId: string
  invitationLifespanHours: number
}

export interface PublicWebConfigData {
  scheme: 'http' | 'https'
  port: number | undefined
}

export interface DocumentStoreConfigData {
  /** As configured: absolute, or relative to the working directory. */
  dir: string
}

interface DataJobLimitsConfigData {
  /** The Prisma transaction timeout of one export or one restore's pass 2. */
  stepTimeoutMs: number
  /** A PostgreSQL duration, for `SET LOCAL statement_timeout`. */
  statementTimeout: string
}

export interface SnapshotStoreConfigData {
  /** As configured: absolute, or relative to the working directory. */
  dir: string
  /** The AES-256-GCM key, 32 bytes. */
  encryptionKey: Buffer
  encryptionKeyId: string
  retentionDays: number
}

export interface ComgateConfigData {
  /** Without a trailing slash, ending in `/v2.0`. */
  apiUrl: string
  /** A CIDR list, comma separated. */
  notifyIps: string
}

export interface PaymentsConfigData {
  /** The keyring of gateway secrets: keyRef to its AES-256-GCM key, 32 bytes. */
  secretKeys: ReadonlyMap<string, Buffer>
  /** The keyRef new secrets are sealed with. */
  secretKeyId: string
  /** What a centre whitelists in the gateway's portal. */
  egressIps: string[]
  liveAllowed: boolean
}

export interface MapTilesConfigData {
  /** With `{z}`, `{x}` and `{y}` placeholders. */
  urlTemplate: string
  userAgent: string
  timeoutMs: number
}

export interface MailConfigData {
  host: string
  port: number
  secure: boolean
  user: string | undefined
  password: string | undefined
  /** The platform's sending address, without a display name. */
  from: string
  /** Refuse a connection that does not upgrade to TLS: stage and production, unless already `secure`. */
  requireTls: boolean
}

export interface TrialsConfigData {
  /** The kill switch (trial design §2.5): off answers 503 TRIAL_SIGNUP_CLOSED. */
  signupEnabled: boolean
  /** Origins answered with CORS on `/trials` (exact match, lower case). */
  signupOrigins: string[]
  /** Hosts a Turnstile answer may name. */
  siteHosts: string[]
  /** HMAC-SHA256 key of `TrialSignup.clientHash`, 32 bytes. */
  clientHashKey: Buffer
  accountEmailDomain: string
  lifetimeDays: number
  provisionConcurrency: number
  maxPerClientDay: number
  maxPerHour: number
  maxActive: number
}

export interface TurnstileConfigData {
  secretKey: string
  verifyUrl: string
  /** One of Cloudflare's published testing secrets (dev only): its answers name no real hostname or action. */
  testingSecret: boolean
}

/** Self-service trial centres (PLT-5) after they exist: their limits and lifecycle. */
export interface TrialLimitsConfigData {
  documentQuotaBytes: number
  /** Days a suspended (expired) trial is kept before the lifecycle task purges it; 0 purges on the next run. */
  purgeGraceDays: number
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
      host: this.configService.getOrThrow<string>('HOST'),
      env: this.configService.getOrThrow<string>('ENV'),
    }
  }

  get tenancy(): TenancyConfigData {
    return {
      centreBaseDomains: this.configService.getOrThrow<string>('CENTRE_BASE_DOMAINS').split(','),
      pathPrefixEnabled: this.configService.getOrThrow<boolean>('CENTRE_PATH_PREFIX_ENABLED'),
      trustProxy: this.configService.getOrThrow<number | string>('TRUST_PROXY'),
    }
  }

  /** The one host platform routes answer on (design §2), lower case, no port. */
  get platformHost(): string {
    return this.configService.getOrThrow<string>('PLATFORM_HOST')
  }

  /** The `bts_platform` login of `PLATFORM_PRISMA_CLIENT` (design §3). */
  get platformDatabaseUrl(): string {
    return this.configService.getOrThrow<string>('PLATFORM_DATABASE_URL')
  }

  get rateLimit(): RateLimitConfigData {
    return {
      clientPerMinute: this.configService.getOrThrow<number>('RATE_LIMIT_CLIENT_PER_MINUTE'),
      centrePerMinute: this.configService.getOrThrow<number>('RATE_LIMIT_CENTRE_PER_MINUTE'),
      missPerMinute: this.configService.getOrThrow<number>('RATE_LIMIT_MISS_PER_MINUTE'),
      platformPerMinute: this.configService.getOrThrow<number>('RATE_LIMIT_PLATFORM_PER_MINUTE'),
      trialPerMinute: this.configService.getOrThrow<number>('RATE_LIMIT_TRIAL_PER_MINUTE'),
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

  get http(): HttpConfigData {
    return {
      timeout: this.configService.getOrThrow<number>('HTTP_TIMEOUT'),
      maxRedirects: this.configService.getOrThrow<number>('HTTP_MAX_REDIRECTS'),
    }
  }

  get keycloakAdmin(): KeycloakAdminConfigData {
    return {
      baseUrl: this.configService.getOrThrow<string>('KEYCLOAK_BASE_URL').replace(/\/+$/, ''),
      realm: this.configService.getOrThrow<string>('KEYCLOAK_REALM'),
      clientId: this.configService.getOrThrow<string>('KEYCLOAK_ADMIN_CLIENT_ID'),
      clientSecret: this.configService.getOrThrow<string>('KEYCLOAK_ADMIN_CLIENT_SECRET'),
      webClientId: this.configService.getOrThrow<string>('KEYCLOAK_WEB_CLIENT_ID'),
      invitationLifespanHours: this.configService.getOrThrow<number>('INVITATION_LIFESPAN_HOURS'),
    }
  }
  /** `ISSUER` when configured (required only by `JWT_STRATEGY=JWKS`). */
  get oidcIssuer(): string | undefined {
    return this.configService.get<string>('ISSUER')
  }

  /** The Keycloak pages' origin, the only one `GET /centre-context` allows by CORS (design §6). */
  get keycloakPublicOrigin(): string {
    return this.configService.getOrThrow<string>('KEYCLOAK_PUBLIC_ORIGIN')
  }

  get publicWeb(): PublicWebConfigData {
    return {
      scheme: this.configService.getOrThrow<'http' | 'https'>('PUBLIC_WEB_SCHEME'),
      port: this.configService.get<number>('PUBLIC_WEB_PORT'),
    }
  }

  get documentStore(): DocumentStoreConfigData {
    return { dir: this.configService.getOrThrow<string>('DOCUMENT_STORE_DIR') }
  }

  get snapshotStore(): SnapshotStoreConfigData {
    return {
      dir: this.configService.getOrThrow<string>('SNAPSHOT_STORE_DIR'),
      encryptionKey: Buffer.from(this.configService.getOrThrow<string>('SNAPSHOT_ENCRYPTION_KEY'), 'base64'),
      encryptionKeyId: this.configService.getOrThrow<string>('SNAPSHOT_ENCRYPTION_KEY_ID'),
      retentionDays: this.configService.getOrThrow<number>('SNAPSHOT_RETENTION_DAYS'),
    }
  }

  get trialLimits(): TrialLimitsConfigData {
    return {
      documentQuotaBytes: this.configService.getOrThrow<number>('TRIAL_DOCUMENT_QUOTA_MB') * 1024 * 1024,
      purgeGraceDays: this.configService.getOrThrow<number>('TRIAL_PURGE_GRACE_DAYS'),
    }
  }

  get dataJobLimits(): DataJobLimitsConfigData {
    return {
      stepTimeoutMs: this.configService.getOrThrow<number>('DATA_JOB_STEP_TIMEOUT_MS'),
      statementTimeout: this.configService.getOrThrow<string>('DATA_JOB_STATEMENT_TIMEOUT'),
    }
  }

  get comgate(): ComgateConfigData {
    return {
      apiUrl: this.configService.getOrThrow<string>('COMGATE_API_URL'),
      notifyIps: this.configService.getOrThrow<string>('COMGATE_NOTIFY_IPS'),
    }
  }

  get payments(): PaymentsConfigData {
    return {
      secretKeys: new Map(
        paymentKeyEntries(this.configService.getOrThrow<string>('PAYMENT_SECRET_KEYS')).map(([keyRef, key]) => [
          keyRef,
          Buffer.from(key, 'base64'),
        ]),
      ),
      secretKeyId: this.configService.getOrThrow<string>('PAYMENT_SECRET_KEY_ID'),
      egressIps: this.configService.getOrThrow<string>('PAYMENT_EGRESS_IPS').split(','),
      liveAllowed: this.configService.getOrThrow<boolean>('PAYMENTS_LIVE_ALLOWED'),
    }
  }

  /** Where the import tool keeps a batch's encrypted source files. */
  get importStoreDir(): string {
    return this.configService.getOrThrow<string>('IMPORT_STORE_DIR')
  }

  /** The HMAC key of the import tombstones, 32 bytes. */
  get importTombstoneKey(): Buffer {
    return Buffer.from(this.configService.getOrThrow<string>('IMPORT_TOMBSTONE_KEY'), 'base64')
  }

  /** The HMAC key of every voucher code hash written (review 2, finding 3), 32 bytes. One per deployment. */
  get voucherCodePepper(): Buffer {
    return Buffer.from(this.configService.getOrThrow<string>('VOUCHER_CODE_PEPPER'), 'base64')
  }

  get mapTiles(): MapTilesConfigData {
    return {
      urlTemplate: this.configService.getOrThrow<string>('MAP_TILE_URL_TEMPLATE'),
      userAgent: this.configService.getOrThrow<string>('MAP_TILE_USER_AGENT'),
      timeoutMs: this.configService.getOrThrow<number>('MAP_TILE_TIMEOUT_MS'),
    }
  }

  get mail(): MailConfigData {
    const secure = this.configService.getOrThrow<boolean>('SMTP_SECURE')
    return {
      host: this.configService.getOrThrow<string>('SMTP_HOST'),
      port: this.configService.getOrThrow<number>('SMTP_PORT'),
      secure,
      user: this.configService.get<string>('SMTP_USER'),
      password: this.configService.get<string>('SMTP_PASSWORD'),
      from: this.configService.getOrThrow<string>('MAIL_FROM_ADDRESS'),
      requireTls: !secure && ['stage', 'production'].includes(this.configService.getOrThrow<string>('ENV')),
    }
  }

  get trials(): TrialsConfigData {
    const list = (key: string) =>
      this.configService
        .getOrThrow<string>(key)
        .split(',')
        .filter((entry) => entry !== '')
    return {
      signupEnabled: this.configService.getOrThrow<boolean>('TRIAL_SIGNUP_ENABLED'),
      signupOrigins: list('TRIAL_SIGNUP_ORIGINS'),
      siteHosts: list('TRIAL_SIGNUP_SITE_HOSTS'),
      clientHashKey: Buffer.from(this.configService.getOrThrow<string>('TRIAL_CLIENT_HASH_KEY'), 'base64'),
      accountEmailDomain: this.configService.getOrThrow<string>('TRIAL_ACCOUNT_EMAIL_DOMAIN'),
      lifetimeDays: this.configService.getOrThrow<number>('TRIAL_LIFETIME_DAYS'),
      provisionConcurrency: this.configService.getOrThrow<number>('TRIAL_PROVISION_CONCURRENCY'),
      maxPerClientDay: this.configService.getOrThrow<number>('TRIAL_MAX_PER_CLIENT_DAY'),
      maxPerHour: this.configService.getOrThrow<number>('TRIAL_MAX_PER_HOUR'),
      maxActive: this.configService.getOrThrow<number>('TRIAL_MAX_ACTIVE'),
    }
  }

  get turnstile(): TurnstileConfigData {
    const secretKey = this.configService.getOrThrow<string>('TURNSTILE_SECRET_KEY')
    return {
      secretKey,
      verifyUrl: this.configService.getOrThrow<string>('TURNSTILE_VERIFY_URL'),
      testingSecret: TURNSTILE_TESTING_SECRETS.includes(secretKey),
    }
  }

  // + externalApi (external-api profile) and one getter per further integrated external service
}
