import { Body, Controller, Get, HttpCode, Post, Query, StreamableFile, UseInterceptors } from '@nestjs/common'
import { ApiBadRequestResponse, ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { Needs } from '../../tenancy/needs.decorator'
import { DAILY_EXPORT_PATH, DAILY_PATH, PAYMENTS_TAG, RECEPTION_PAYMENTS_PATH } from '../config'
import { DailyPaymentsDto, DailyPaymentsExportReqDto, DailyPaymentsQuery } from './daily-payments.dto'
import { DailyPaymentsService } from './daily-payments.service'

/**
 * "Platby dne" (PAY-5, payments design §2.14). This controller stands before `DeskPaymentsController` in the module, so
 * `daily` is not read as its `:paymentId` (plan P17).
 */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(PAYMENTS_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.core()
@Controller(RECEPTION_PAYMENTS_PATH)
export class DailyPaymentsController {
  constructor(private readonly daily: DailyPaymentsService) {}

  @Get(DAILY_PATH)
  @ApiOkResponse({ type: DailyPaymentsDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  get(@Query() query: DailyPaymentsQuery): Promise<DailyPaymentsDto> {
    return this.daily.get(query)
  }

  @Post(DAILY_EXPORT_PATH)
  @ApiProduces('text/csv')
  @ApiOkResponse({ schema: { type: 'string' } })
  @ApiBadRequestResponse({ type: ErrorDto })
  @HttpCode(200)
  export(@Body() body: DailyPaymentsExportReqDto): Promise<StreamableFile> {
    return this.daily.export(body)
  }
}
