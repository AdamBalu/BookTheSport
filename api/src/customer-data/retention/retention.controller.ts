import { Body, Controller, Get, HttpCode, Put, Query, UseInterceptors } from '@nestjs/common'
import { ApiBadRequestResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { Needs } from '../../tenancy/needs.decorator'
import { CUSTOMER_DATA_TAG, RETENTION_IMPACT_PATH, RETENTION_PATH } from '../config'
import { RetentionDto, RetentionImpactDto, RetentionImpactQuery, SaveRetentionDto } from './retention.dto'
import { RetentionService } from './retention.service'

/** GDPR-2 (customer-data-gdpr design §4.1): the centre admin's inactivity period. Never support. */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(CUSTOMER_DATA_TAG)
@Needs.core()
@Controller(CUSTOMER_DATA_TAG)
@UseInterceptors(NoStoreInterceptor)
export class RetentionController {
  constructor(private readonly retention: RetentionService) {}

  @Get(RETENTION_PATH)
  @ApiOkResponse({ type: RetentionDto })
  get(): Promise<RetentionDto> {
    return this.retention.get()
  }

  @Get(RETENTION_IMPACT_PATH)
  @ApiOkResponse({ type: RetentionImpactDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  impact(@Query() query: RetentionImpactQuery): Promise<RetentionImpactDto> {
    return this.retention.impact(query)
  }

  @Put(RETENTION_PATH)
  @ApiOkResponse({ type: RetentionDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @HttpCode(200)
  save(@Body() body: SaveRetentionDto): Promise<RetentionDto> {
    return this.retention.save(body)
  }
}
