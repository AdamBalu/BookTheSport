import axios, { AxiosRequestConfig } from 'axios'

import { CustomLogger } from '../logging/logger.service'
import { TokenDto } from './auth.dto'

/** Seconds before `expires_in` at which a cached token counts as expired. */
const PROTECTION_INTERVAL = 60

/**
 * Machine-to-machine tokens for an external service, cached in memory and never persisted. Deviation from the
 * reference's boot-time refresh loop: a token is fetched when first needed and again once it is within 60 s of expiry
 * (concurrent callers share one fetch), so no timer outlives the app and the api boots without the provider.
 */
export abstract class AuthService {
  private token: TokenDto | null = null
  private expiresAt = 0
  private pending: Promise<string> | null = null

  protected constructor(protected readonly logger: CustomLogger) {}

  /** The token-endpoint request. */
  abstract get config(): AxiosRequestConfig

  /** Display name for logs. */
  abstract readonly provider: string

  async getAccessToken(): Promise<string> {
    if (this.token && Date.now() < this.expiresAt) return this.token.access_token
    this.pending ??= this.fetchToken().finally(() => {
      this.pending = null
    })
    return this.pending
  }

  /** Forgets the cached token, e.g. after the provider rejected it (revoked, or the realm keys rotated). */
  invalidate(): void {
    this.token = null
    this.expiresAt = 0
  }

  private async fetchToken(): Promise<string> {
    this.logger.log(`Renewing ${this.provider} access token`)
    try {
      const { data } = await axios<TokenDto>(this.config)
      this.token = data
      this.expiresAt = Date.now() + (data.expires_in - PROTECTION_INTERVAL) * 1_000
      return data.access_token
    } catch (err: unknown) {
      // The axios error carries the request config (with the client secret): log its message only.
      this.logger.warn({
        message: `${this.provider} unable to fetch access token`,
        code: 'OUTBOUND_TOKEN_FAILED',
        reason: err instanceof Error ? err.message : String(err),
      })
      throw err
    }
  }
}
