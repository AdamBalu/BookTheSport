import { Controller, Get, Header } from '@nestjs/common'
import {
  ApiExcludeEndpoint,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger'

import { Public } from '../auth/authentication/public.decorator'
import { ErrorDto } from '../common/dto/error.dto'
import { CentreScope } from '../tenancy/centre-scope.decorator'
import { CentreContextDto } from './centre-context.dto'
import { CentreContextService } from './centre-context.service'
import { CENTRE_CONTEXT_SCRIPT_PATH, CENTRE_CONTEXT_TAG } from './config'

/** The answer depends on the address it was requested on; shared caches must not serve it across centres. */
const CENTRE_CONTEXT_VARY = 'Host, X-Forwarded-Host'
const CENTRE_CONTEXT_CACHE_CONTROL = 'private, no-cache'

/** Public: guests see centre pages, and the context carries no personal data (design §b). */
@Public()
@ApiTags(CENTRE_CONTEXT_TAG)
@Controller()
export class CentreContextController {
  constructor(private readonly centreContext: CentreContextService) {}

  @Get(CENTRE_CONTEXT_TAG)
  @Header('Vary', CENTRE_CONTEXT_VARY)
  @Header('Cache-Control', CENTRE_CONTEXT_CACHE_CONTROL)
  @ApiOkResponse({ type: CentreContextDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiTooManyRequestsResponse({ type: ErrorDto })
  get(): Promise<CentreContextDto> {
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
