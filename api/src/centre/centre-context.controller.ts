import { Controller, Get, Header, Req, Res } from '@nestjs/common'
import {
  ApiExcludeEndpoint,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger'
import { Request, Response } from 'express'

import { Public } from '../auth/authentication/public.decorator'
import { ErrorDto } from '../common/dto/error.dto'
import { AppConfigService } from '../config/app-config.service'
import { AvailableWhenSuspended } from '../tenancy/available-when-suspended.decorator'
import { CentreScope } from '../tenancy/centre-scope.decorator'
import { Needs } from '../tenancy/needs.decorator'
import { CentreContextDto } from './centre-context.dto'
import { CentreContextService } from './centre-context.service'
import { CENTRE_CONTEXT_SCRIPT_PATH, CENTRE_CONTEXT_TAG } from './config'

/** The answer depends on the address it was requested on; shared caches must not serve it across centres. */
const CENTRE_CONTEXT_VARY = 'Host, X-Forwarded-Host'
/** The JSON route also answers per Origin: only the Keycloak pages' origin gets CORS (design §6). */
const CENTRE_CONTEXT_JSON_VARY = `${CENTRE_CONTEXT_VARY}, Origin`
const CENTRE_CONTEXT_CACHE_CONTROL = 'private, no-cache'

/**
 * Public: guests see centre pages, and the context carries no personal data (design §b). Available on a suspended
 * centre: the web boots from it into the suspended view (PLT-2).
 */
@Public()
@AvailableWhenSuspended()
@ApiTags(CENTRE_CONTEXT_TAG)
@Needs.core()
@Controller()
export class CentreContextController {
  constructor(
    private readonly centreContext: CentreContextService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * CORS for the Keycloak origin only (ADR-0027 draft): the sign-in pages fetch this JSON to apply the look. No
   * credentials; any other origin gets no `Access-Control-Allow-Origin`. The `.js` route never has CORS.
   */
  @Get(CENTRE_CONTEXT_TAG)
  @Header('Vary', CENTRE_CONTEXT_JSON_VARY)
  @Header('Cache-Control', CENTRE_CONTEXT_CACHE_CONTROL)
  @ApiOkResponse({ type: CentreContextDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiTooManyRequestsResponse({ type: ErrorDto })
  get(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<CentreContextDto> {
    const origin = this.config.keycloakPublicOrigin
    if (req.headers.origin === origin) res.setHeader('Access-Control-Allow-Origin', origin)
    return this.centreContext.get()
  }

  // Express adds the ETag (and answers 304 to a matching If-None-Match).
  @CentreScope('optional')
  @Get(CENTRE_CONTEXT_SCRIPT_PATH)
  @ApiExcludeEndpoint()
  @Header('Content-Type', 'application/javascript; charset=utf-8')
  @Header('Vary', CENTRE_CONTEXT_VARY)
  @Header('Cache-Control', CENTRE_CONTEXT_CACHE_CONTROL)
  @Header('X-Content-Type-Options', 'nosniff')
  getScript(): Promise<string> {
    return this.centreContext.getScript()
  }
}
