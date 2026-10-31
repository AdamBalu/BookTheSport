import { Body, Controller, HttpCode, Param, Post, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { PAYMENT_REFUNDS_PATH, PAYMENTS_PATH, PAYMENTS_TAG } from '../config'
import { ManualRefundsService } from './manual-refunds.service'
import { CreateRefundDto, RefundDto } from './refunds.dto'

/** Payments design §4: refunds, reception plus the Refund permission (`assertMayRefund`). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(PAYMENTS_TAG)
@UseInterceptors(NoStoreInterceptor)
@Controller(PAYMENTS_PATH)
export class RefundsController {
  constructor(private readonly manualRefunds: ManualRefundsService) {}

  @Post(`:paymentId/${PAYMENT_REFUNDS_PATH}`)
  @ApiCreatedResponse({ type: [RefundDto] })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@Param('paymentId') paymentId: string, @Body() body: CreateRefundDto): Promise<RefundDto[]> {
    return this.manualRefunds.create(paymentId, body)
  }
}
