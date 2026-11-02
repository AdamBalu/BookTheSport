import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseInterceptors } from '@nestjs/common'
import {
  ApiBadGatewayResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { PaginatedQuery, Paginator } from '../../common/dto/paginator.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CUSTOMERS_TAG } from '../../customer/config'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { createPaginatedDto } from '../../utils/paginator.utils'
import {
  CREDIT_CUSTOMER_PARAM,
  CREDIT_TAG,
  CUSTOMER_CREDIT_ENTRIES_PATH,
  CUSTOMER_CREDIT_PATH,
  WALLET_ENTRIES_PATH,
  WALLET_PATH,
  WALLET_TOP_UPS_PATH,
} from '../config'
import { PaymentStartDto } from '../payments.dto'
import { CreditEntryDto, CreditEntryPage, CustomerCreditDto, WalletDto, WalletTopUpReqDto } from './credit.dto'
import { WalletService } from './wallet.service'
import { WalletTopUpsService } from './wallet-top-ups.service'

/** CRD-6 (credit design §4): the customer's own balance and account at this centre. */
@Access.signedIn()
@ApiTags(CREDIT_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.core()
@Controller(WALLET_PATH)
export class WalletController {
  constructor(
    private readonly walletService: WalletService,
    private readonly walletTopUps: WalletTopUpsService,
  ) {}

  @Get()
  @ApiOkResponse({ type: WalletDto })
  @ApiConflictResponse({ type: ErrorDto })
  getWallet(): Promise<WalletDto> {
    return this.walletService.getWallet()
  }

  @Needs.all(CentreModuleEnum.CREDIT)
  @Get(WALLET_ENTRIES_PATH)
  @ApiOkResponse({ type: CreditEntryPage })
  @ApiConflictResponse({ type: ErrorDto })
  async getEntries(@Query() query: PaginatedQuery): Promise<Paginator<CreditEntryDto>> {
    const { data, total } = await this.walletService.getEntries(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  /** No request transaction: the gateway is called with no connection held. */
  @Needs.all(CentreModuleEnum.CREDIT, CentreModuleEnum.ONLINE_PAYMENTS)
  @Post(WALLET_TOP_UPS_PATH)
  @ManualTenantTransaction()
  @ApiCreatedResponse({ type: PaymentStartDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiBadGatewayResponse({ type: ErrorDto })
  @HttpCode(201)
  topUp(@Body() body: WalletTopUpReqDto): Promise<PaymentStartDto> {
    return this.walletTopUps.start(body)
  }
}

/** The same account as the reception reads it. Support sees no money route in v1 (credit design §4). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CREDIT_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.all(CentreModuleEnum.CREDIT)
@Controller(CUSTOMERS_TAG)
export class CustomerCreditController {
  constructor(private readonly walletService: WalletService) {}

  @Get(CUSTOMER_CREDIT_PATH)
  @ApiOkResponse({ type: CustomerCreditDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  get(@Param(CREDIT_CUSTOMER_PARAM, ParseUUIDPipe) customerId: string): Promise<CustomerCreditDto> {
    return this.walletService.getCustomerCredit(customerId)
  }

  @Get(CUSTOMER_CREDIT_ENTRIES_PATH)
  @ApiOkResponse({ type: CreditEntryPage })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  async getEntries(
    @Param(CREDIT_CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Query() query: PaginatedQuery,
  ): Promise<Paginator<CreditEntryDto>> {
    const { data, total } = await this.walletService.getCustomerEntries(customerId, query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }
}
