import { Body, Controller, Get, Header, Headers, HttpCode, Ip, Param, Post, UseGuards } from '@nestjs/common'
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger'

import { Public } from '../../auth/authentication/public.decorator'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoBodyLog } from '../../logging/no-body-log.decorator'
import { CentreScope } from '../../tenancy/centre-scope.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { PLATFORM_LIMITER, TRIAL_LIMITER } from '../../throttling/rate-limit.options'
import { RateLimiter } from '../../throttling/rate-limiter.decorator'
import { TRIAL_CONFIG_PATH, TRIAL_PARAM, TRIAL_TOKEN_HEADER, TRIALS_TAG } from './config'
import { TrialHostGuard } from './trial-host.guard'
import { CreateTrialDto, TrialCreatedDto, TrialSignupConfigDto, TrialStatusDto } from './trials.dto'
import { TrialsService } from './trials.service'

/** What a credential-bearing answer must never be: kept by a browser, a proxy or a CDN. */
const NO_STORE = 'no-store'

/**
 * Trial design §2 (PLT-5): the site's anonymous trial signup and its status poll. `@Public()`, justified: a visitor
 * starts a trial without any account (the owner's "just the centre's name"), so no token can exist yet; Turnstile, the
 * honeypot, the `trial` rate limiter, the caps and the kill switch guard the signup instead (design §2.5, §6 S1), and
 * the status poll is opened by its 256-bit token alone. The one other public surface beside health that resolves no
 * centre. Served on `PLATFORM_HOST` only (`TrialHostGuard`), with CORS for the site's origins (`TrialCorsMiddleware`).
 */
@CentreScope('none')
@Public()
@ApiTags(TRIALS_TAG)
@ApiNotFoundResponse({ type: ErrorDto })
@ApiTooManyRequestsResponse({ type: ErrorDto })
@Needs.core()
@UseGuards(TrialHostGuard)
@Controller(TRIALS_TAG)
export class TrialsController {
  constructor(private readonly trials: TrialsService) {}

  @RateLimiter(PLATFORM_LIMITER)
  @Get(TRIAL_CONFIG_PATH)
  @ApiOkResponse({ type: TrialSignupConfigDto })
  getConfig(): TrialSignupConfigDto {
    return this.trials.getConfig()
  }

  /** 202: the centre is prepared in the background; the answer holds the only copy of the password. */
  @RateLimiter(TRIAL_LIMITER)
  @Post()
  @NoBodyLog()
  @Header('Cache-Control', NO_STORE)
  @ApiAcceptedResponse({ type: TrialCreatedDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  @HttpCode(202)
  create(@Body() body: CreateTrialDto, @Ip() ip: string): Promise<TrialCreatedDto> {
    return this.trials.create(body, ip)
  }

  /** 404 for an unknown id, another trial's id, or a wrong or missing token alike (trial design §2.3, §6 S8). */
  @RateLimiter(PLATFORM_LIMITER)
  @Get(`:${TRIAL_PARAM}`)
  @ApiHeader({ name: TRIAL_TOKEN_HEADER, required: true })
  @Header('Cache-Control', NO_STORE)
  @ApiOkResponse({ type: TrialStatusDto })
  get(
    @Param(TRIAL_PARAM) trialId: string,
    @Headers(TRIAL_TOKEN_HEADER) token: string | undefined,
  ): Promise<TrialStatusDto> {
    return this.trials.getStatus(trialId, token)
  }
}
