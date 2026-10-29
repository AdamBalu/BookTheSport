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

/** Public: guests see centre pages, and the context carries no personal data (design §b). */
@Public()
@ApiTags(CENTRE_CONTEXT_TAG)
@Controller()
export class CentreContextController {
  constructor(private readonly centreContext: CentreContextService) {}

  @Get(CENTRE_CONTEXT_TAG)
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
  @Header('Cache-Control', 'no-cache')
  @Header('X-Content-Type-Options', 'nosniff')
  getScript(): Promise<string> {
    return this.centreContext.getScript()
  }
}
