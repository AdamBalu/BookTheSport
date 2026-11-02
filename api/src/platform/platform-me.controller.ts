import { Controller, Get } from '@nestjs/common'
import { ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../auth/authorization/access.decorator'
import { ErrorDto } from '../common/dto/error.dto'
import { CentreScope } from '../tenancy/centre-scope.decorator'
import { Needs } from '../tenancy/needs.decorator'
import { PLATFORM_ME_PATH, PLATFORM_TAG } from './config'
import { PlatformMeDto } from './platform-me.dto'
import { PlatformMeService } from './platform-me.service'

@CentreScope('none')
@Access.platformAdmin()
@ApiTags(PLATFORM_TAG)
@Needs.core()
@Controller(PLATFORM_TAG)
export class PlatformMeController {
  constructor(private readonly platformMe: PlatformMeService) {}

  @Get(PLATFORM_ME_PATH)
  @ApiOkResponse({ type: PlatformMeDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  get(): Promise<PlatformMeDto> {
    return this.platformMe.get()
  }
}
