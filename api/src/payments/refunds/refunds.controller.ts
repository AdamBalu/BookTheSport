import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { Paginator } from '../../common/dto/paginator.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { Needs } from '../../tenancy/needs.decorator'
import { createPaginatedDto } from '../../utils/paginator.utils'
import {
  PAYMENT_REFUNDS_PATH,
  PAYMENTS_PATH,
  PAYMENTS_TAG,
  REFUND_PREVIEW_PATH,
  REFUND_RESOLVE_PATH,
  REFUNDS_PATH,
} from '../config'
import { ManualRefundsService } from './manual-refunds.service'
import { RefundRowDto, RefundRowPage, RefundsQuery } from './refund-rows.dto'
import { CreateRefundDto, RefundDto, RefundPreviewDto, RefundPreviewQuery, ResolveRefundDto } from './refunds.dto'

/** Payments design §4: refunds, reception plus the Refund permission (`assertMayRefund`). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(PAYMENTS_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.core()
@Controller(PAYMENTS_PATH)
export class RefundsController {
  constructor(private readonly manualRefunds: ManualRefundsService) {}

  @Get(`:paymentId/${PAYMENT_REFUNDS_PATH}/${REFUND_PREVIEW_PATH}`)
  @ApiOkResponse({ type: RefundPreviewDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  preview(
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Query() query: RefundPreviewQuery,
  ): Promise<RefundPreviewDto> {
    return this.manualRefunds.preview(paymentId, query)
  }

  @Post(`:paymentId/${PAYMENT_REFUNDS_PATH}`)
  @ApiCreatedResponse({ type: [RefundDto] })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@Param('paymentId', ParseUUIDPipe) paymentId: string, @Body() body: CreateRefundDto): Promise<RefundDto[]> {
    return this.manualRefunds.create(paymentId, body)
  }
}

/** Payments design §4: the "Vrácení" screen and its resolve, for the same people. */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(PAYMENTS_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.core()
@Controller(REFUNDS_PATH)
export class RefundsQueueController {
  constructor(private readonly manualRefunds: ManualRefundsService) {}

  @Get()
  @ApiOkResponse({ type: RefundRowPage })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  async getAll(@Query() query: RefundsQuery): Promise<Paginator<RefundRowDto>> {
    const { data, total } = await this.manualRefunds.getAll(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @Post(`:refundId/${REFUND_RESOLVE_PATH}`)
  @ApiOkResponse({ type: RefundDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  resolve(@Param('refundId', ParseUUIDPipe) refundId: string, @Body() body: ResolveRefundDto): Promise<RefundDto> {
    return this.manualRefunds.resolve(refundId, body)
  }
}
