import { Body, Controller, Get, HttpCode, Ip, Param, ParseUUIDPipe, Post, Query, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { BillingDocumentDto } from '../../common/dto/billing-document.dto'
import { ErrorDto } from '../../common/dto/error.dto'
import { GetPaginatedDto, Paginator } from '../../common/dto/paginator.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CodeRoute } from '../../products/codes/code-route'
import { Needs } from '../../tenancy/needs.decorator'
import { createPaginatedDto } from '../../utils/paginator.utils'
import {
  DUE_PARTS_PATH,
  OPEN_ITEMS_PATH,
  PAYMENT_DUE_PATH,
  PAYMENT_INVOICE_PATH,
  PAYMENT_PREVIEW_PATH,
  PAYMENTS_TAG,
  RECEPTION_PAYMENTS_PATH,
  WRITE_OFF_PATH,
} from '../config'
import {
  DeskDueDto,
  DeskDueQuery,
  DeskPaymentDto,
  DeskPaymentPreviewDto,
  DeskPaymentPreviewReqDto,
  InvoiceRequestDto,
  OpenItemDto,
  OpenItemsQuery,
  RecordedPaymentsDto,
  RecordPaymentsDto,
  WriteOffDto,
} from './desk-payments.dto'
import { DeskPaymentsService } from './desk-payments.service'
import { WriteOffService } from './write-off.service'

/** Payments design §4: what reception records. Support holders see no money routes in v1. */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(PAYMENTS_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.core()
@Controller(RECEPTION_PAYMENTS_PATH)
export class DeskPaymentsController {
  constructor(private readonly deskPayments: DeskPaymentsService) {}

  // The fixed segments before `:paymentId` (plan P17).
  @Get(PAYMENT_DUE_PATH)
  @ApiOkResponse({ type: DeskDueDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  getDue(@Query() query: DeskDueQuery): Promise<DeskDueDto> {
    return this.deskPayments.getDue(query)
  }

  @Post(PAYMENT_PREVIEW_PATH)
  @ApiOkResponse({ type: DeskPaymentPreviewDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  preview(@Body() body: DeskPaymentPreviewReqDto): Promise<DeskPaymentPreviewDto> {
    return this.deskPayments.preview(body)
  }

  @Get(OPEN_ITEMS_PATH)
  @ApiOkResponse({ type: GetPaginatedDto(OpenItemDto) })
  async getOpenItems(@Query() query: OpenItemsQuery): Promise<Paginator<OpenItemDto>> {
    const { data, total } = await this.deskPayments.getOpenItems(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  // A voucher's code may be in the body (passes design §4.2).
  @CodeRoute()
  @Post()
  @ApiCreatedResponse({ type: RecordedPaymentsDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  record(@Body() body: RecordPaymentsDto, @Ip() ip: string): Promise<RecordedPaymentsDto> {
    return this.deskPayments.record(body, ip)
  }

  @Get(':paymentId')
  @ApiOkResponse({ type: DeskPaymentDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  get(@Param('paymentId', ParseUUIDPipe) paymentId: string): Promise<DeskPaymentDto> {
    return this.deskPayments.get(paymentId)
  }

  @Post(`:paymentId/${PAYMENT_INVOICE_PATH}`)
  @ApiCreatedResponse({ type: BillingDocumentDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  issueInvoice(
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() body: InvoiceRequestDto,
  ): Promise<BillingDocumentDto> {
    return this.deskPayments.issueInvoice(paymentId, body)
  }
}

/** Payments design §2.11: the centre admin's write-off of a debt. */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(PAYMENTS_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.core()
@Controller(DUE_PARTS_PATH)
export class DuePartsController {
  constructor(private readonly writeOffs: WriteOffService) {}

  @Post(`:duePartId/${WRITE_OFF_PATH}`)
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(204)
  writeOff(@Param('duePartId', ParseUUIDPipe) duePartId: string, @Body() body: WriteOffDto): Promise<void> {
    return this.writeOffs.writeOff(duePartId, body)
  }
}
