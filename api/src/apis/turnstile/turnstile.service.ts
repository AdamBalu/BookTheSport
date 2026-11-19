import { HttpService } from '@nestjs/axios'
import { Injectable } from '@nestjs/common'
import { firstValueFrom } from 'rxjs'

import { AppConfigService } from '../../config/app-config.service'
import { CustomLogger } from '../../logging/logger.service'
import { TurnstileOutcomeEnum, TurnstileVerifyResponse } from './turnstile.dto'

/**
 * Cloudflare Turnstile's server-side validation (trial design §2.5), hand-written: one call. A token passes only when
 * Cloudflare says `success`, for one of `TRIAL_SIGNUP_SITE_HOSTS` and the expected action; Cloudflare's testing
 * secrets (dev only, refused by the config schema when deployed) answer `example.com` and no action, so only `success`
 * counts for them. The log carries the outcome and Cloudflare's error codes, never the token, the secret or an address.
 */
@Injectable()
export class TurnstileService {
  constructor(
    private readonly http: HttpService,
    private readonly config: AppConfigService,
    private readonly logger: CustomLogger,
  ) {}

  async verify(token: string, action: string): Promise<TurnstileOutcomeEnum> {
    const { secretKey, verifyUrl, testingSecret } = this.config.turnstile
    let answer: TurnstileVerifyResponse
    try {
      const { data } = await firstValueFrom(
        this.http.post<TurnstileVerifyResponse>(
          verifyUrl,
          { secret: secretKey, response: token },
          // A deadline for the whole call: axios's `timeout` (HttpModule) bounds an idle socket only.
          { signal: AbortSignal.timeout(this.config.http.timeout) },
        ),
      )
      answer = data
    } catch (err: unknown) {
      this.logger.warn({
        message: 'Turnstile could not be asked',
        code: 'TURNSTILE_UNAVAILABLE',
        reason: err instanceof Error ? err.message : String(err),
      })
      return TurnstileOutcomeEnum.UNAVAILABLE
    }
    const passed =
      answer.success === true &&
      (testingSecret ||
        (this.config.trials.siteHosts.includes((answer.hostname ?? '').toLowerCase()) && answer.action === action))
    if (!passed) {
      this.logger.log({
        message: 'Turnstile token rejected',
        code: 'TURNSTILE_REJECTED',
        errorCodes: answer['error-codes'] ?? [],
      })
    }
    return passed ? TurnstileOutcomeEnum.PASSED : TurnstileOutcomeEnum.REJECTED
  }
}
