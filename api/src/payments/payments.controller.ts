import { Body, Controller, Get, HttpCode, Ip, Param, ParseUUIDPipe, Post, Query, UseInterceptors } from '@nestjs/common'
import {
  ApiBadGatewayResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../auth/authorization/staff-role.enum'
import { PayOrderDto } from '../booking/bookings/booking-payment.service'
import { BillingDocumentDto } from '../common/dto/billing-document.dto'
import { ErrorDto } from '../common/dto/error.dto'
import { GetPaginatedDto, PaginatedQuery, Paginator } from '../common/dto/paginator.dto'
import { NoStoreInterceptor } from '../common/interceptors/no-store.interceptor'
import { CUSTOMERS_TAG } from '../customer/config'
import { GatewayCodeRoute } from '../products/codes/code-route'
import { CentreModuleEnum } from '../tenancy/centre-modules'
import { ManualTenantTransaction } from '../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../tenancy/needs.decorator'
import { createPaginatedDto } from '../utils/paginator.utils'
import {
  CREDIT_CUSTOMER_PARAM,
  CUSTOMER_IMPORTED_DOCUMENTS_PATH,
  CUSTOMER_PAYMENTS_PATH,
  ME_PATH,
  MY_DEBT_PAYMENTS_PATH,
  MY_IMPORTED_DOCUMENTS_PATH,
  MY_ORDER_PAYMENTS_PATH,
  MY_PAYMENTS_PATH,
  ORDER_PAY_PATH,
  PAY_ORDERS_PATH,
  PAYMENT_CANCEL_PATH,
  PAYMENT_INVOICE_PATH,
  PAYMENT_REFRESH_PATH,
  PAYMENTS_TAG,
} from './config'
import { InvoiceRequestDto } from './desk/desk-payments.dto'
import { MyPaymentDto, PaymentStartDto, PayOnlineDto } from './payments.dto'
import { PaymentsService } from './payments.service'

/**
 * Paying a held order (payments design §2.5). It lives here and not with the order routes, because booking must not
 * import payments. No request transaction: the gateway is called with no connection held. The body may hold a code.
 */
@Access.signedIn()
@ApiTags(PAYMENTS_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.all(CentreModuleEnum.ONLINE_PAYMENTS)
@Controller(PAY_ORDERS_PATH)
export class OrderPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post(`:orderId/${ORDER_PAY_PATH}`)
  @GatewayCodeRoute()
  @ApiCreatedResponse({ type: PaymentStartDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiBadGatewayResponse({ type: ErrorDto })
  @HttpCode(201)
  pay(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() body: PayOrderDto,
    @Ip() ip: string,
  ): Promise<PaymentStartDto> {
    return this.payments.startForHeldOrder(orderId, body, ip)
  }
}

/**
 * Paying later online (payments design §2.12): a pay-later order or the whole debt, amounts from the server. No request
 * transaction, as the gateway is called with no connection held.
 */
@Access.signedIn()
@ApiTags(PAYMENTS_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.all(CentreModuleEnum.ONLINE_PAYMENTS)
@Controller(ME_PATH)
export class PayLaterController {
  constructor(private readonly payments: PaymentsService) {}

  @Post(MY_ORDER_PAYMENTS_PATH)
  @ManualTenantTransaction()
  @ApiCreatedResponse({ type: PaymentStartDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiBadGatewayResponse({ type: ErrorDto })
  @HttpCode(201)
  payOrder(@Param('orderId', ParseUUIDPipe) orderId: string, @Body() body: PayOnlineDto): Promise<PaymentStartDto> {
    return this.payments.startForOwnOrder(orderId, body)
  }

  @Post(MY_DEBT_PAYMENTS_PATH)
  @ManualTenantTransaction()
  @ApiCreatedResponse({ type: PaymentStartDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiBadGatewayResponse({ type: ErrorDto })
  @HttpCode(201)
  payDebts(@Body() body: PayOnlineDto): Promise<PaymentStartDto> {
    return this.payments.startForDebts(body)
  }
}

/** The customer's own payments (payments design §4): another customer's is 404. */
@Access.signedIn()
@ApiTags(PAYMENTS_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.core()
@Controller(MY_PAYMENTS_PATH)
export class MyPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  @ApiOkResponse({ type: GetPaginatedDto(MyPaymentDto) })
  async getAll(@Query() query: PaginatedQuery): Promise<Paginator<MyPaymentDto>> {
    const { data, total } = await this.payments.getAll(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @Get(':paymentId')
  @ApiOkResponse({ type: MyPaymentDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  get(@Param('paymentId', ParseUUIDPipe) paymentId: string): Promise<MyPaymentDto> {
    return this.payments.get(paymentId)
  }

  @Post(`:paymentId/${PAYMENT_REFRESH_PATH}`)
  @ManualTenantTransaction()
  @ApiOkResponse({ type: MyPaymentDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @HttpCode(200)
  refresh(@Param('paymentId', ParseUUIDPipe) paymentId: string): Promise<MyPaymentDto> {
    return this.payments.refresh(paymentId)
  }

  @Post(`:paymentId/${PAYMENT_CANCEL_PATH}`)
  @ManualTenantTransaction()
  @ApiOkResponse({ type: MyPaymentDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiBadGatewayResponse({ type: ErrorDto })
  @HttpCode(200)
  cancel(@Param('paymentId', ParseUUIDPipe) paymentId: string): Promise<MyPaymentDto> {
    return this.payments.cancel(paymentId)
  }

  @Post(`:paymentId/${PAYMENT_INVOICE_PATH}`)
  @ApiCreatedResponse({ type: BillingDocumentDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  issueInvoice(
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() body: InvoiceRequestDto,
  ): Promise<BillingDocumentDto> {
    return this.payments.issueInvoice(paymentId, body)
  }
}

/** The documents the old system issued to the caller (data migration design §3.3 stage F), listed under "Moje platby". */
@Access.signedIn()
@ApiTags(PAYMENTS_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.core()
@Controller(ME_PATH)
export class MyImportedDocumentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get(MY_IMPORTED_DOCUMENTS_PATH)
  @ApiOkResponse({ type: GetPaginatedDto(BillingDocumentDto) })
  async getAll(@Query() query: PaginatedQuery): Promise<Paginator<BillingDocumentDto>> {
    const { data, total } = await this.payments.getImportedDocuments(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }
}

/** The same list as the reception reads it on the customer card. Support sees no money route in v1 (credit design §4). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(PAYMENTS_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.core()
@Controller(CUSTOMERS_TAG)
export class CustomerPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get(CUSTOMER_PAYMENTS_PATH)
  @ApiOkResponse({ type: GetPaginatedDto(MyPaymentDto) })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  async getAll(
    @Param(CREDIT_CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Query() query: PaginatedQuery,
  ): Promise<Paginator<MyPaymentDto>> {
    const { data, total } = await this.payments.getOfCustomer(customerId, query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @Get(CUSTOMER_IMPORTED_DOCUMENTS_PATH)
  @ApiOkResponse({ type: GetPaginatedDto(BillingDocumentDto) })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  async getImportedDocuments(
    @Param(CREDIT_CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Query() query: PaginatedQuery,
  ): Promise<Paginator<BillingDocumentDto>> {
    const { data, total } = await this.payments.getImportedDocumentsOfCustomer(customerId, query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }
}
