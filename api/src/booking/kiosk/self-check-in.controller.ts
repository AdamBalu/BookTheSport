import { Body, Controller, HttpCode, Post, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { SELF_CHECK_IN_PATH, SELF_CHECK_IN_TAG } from '../config'
import { SelfCheckInDto, SelfCheckInResultDto } from './self-check-in.dto'
import { SelfCheckInService } from './self-check-in.service'

/**
 * Check-in design §2.7, §4.1: the one route a paired tablet's token opens, and the only thing it opens. No request
 * transaction: a lost race retries in a transaction of its own (`SelfCheckInService`).
 */
@Access.kiosk()
@ApiTags(SELF_CHECK_IN_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.all(CentreModuleEnum.RESERVATIONS, CentreModuleEnum.CHECK_IN)
@Controller(SELF_CHECK_IN_PATH)
export class SelfCheckInController {
  constructor(private readonly selfCheckIn: SelfCheckInService) {}

  @ManualTenantTransaction()
  @Post()
  @ApiHeader({ name: 'X-Kiosk-Token', required: true })
  @ApiOkResponse({ type: SelfCheckInResultDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiUnauthorizedResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  @HttpCode(200)
  checkIn(@Body() body: SelfCheckInDto): Promise<SelfCheckInResultDto> {
    return this.selfCheckIn.checkIn(body)
  }
}
