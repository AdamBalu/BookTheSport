import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, UseInterceptors } from '@nestjs/common'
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
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CUSTOMERS_TAG } from '../../customer/config'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import {
  CREDIT_CUSTOMER_PARAM,
  CREDIT_PAYOUTS_PATH,
  CREDIT_TAG,
  CREDIT_TOP_UPS_PATH,
  CUSTOMER_CREDIT_RESTORE_PATH,
  RECEPTION_CUSTOMERS_PATH,
} from '../config'
import { DeskPayoutReqDto, DeskTopUpDto, DeskTopUpReqDto } from '../desk/desk-payments.dto'
import { DeskPaymentsService } from '../desk/desk-payments.service'
import { RefundDto } from '../refunds/refunds.dto'
import { CustomerCreditDto, RestoreExpiredReqDto } from './credit.dto'
import { DeskPayoutsService } from './desk-payouts.service'
import { WalletService } from './wallet.service'

/** Credit design §4: credit money the reception moves. Support sees no money route in v1. */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CREDIT_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.all(CentreModuleEnum.CREDIT)
@Controller(RECEPTION_CUSTOMERS_PATH)
export class DeskCreditController {
  constructor(
    private readonly deskPayments: DeskPaymentsService,
    private readonly payouts: DeskPayoutsService,
  ) {}

  @Post(CREDIT_TOP_UPS_PATH)
  @ApiCreatedResponse({ type: DeskTopUpDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  topUp(
    @Param(CREDIT_CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Body() body: DeskTopUpReqDto,
  ): Promise<DeskTopUpDto> {
    return this.deskPayments.topUp(customerId, body)
  }

  @Post(CREDIT_PAYOUTS_PATH)
  @ApiCreatedResponse({ type: RefundDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  payout(
    @Param(CREDIT_CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Body() body: DeskPayoutReqDto,
  ): Promise<RefundDto> {
    return this.payouts.payout(customerId, body)
  }
}

/** Credit design §2.8: what expiry took, put back by a centre admin. The only staff write that takes no money. */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(CREDIT_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.all(CentreModuleEnum.CREDIT)
@Controller(CUSTOMERS_TAG)
export class CreditRestoreController {
  constructor(private readonly walletService: WalletService) {}

  @Post(CUSTOMER_CREDIT_RESTORE_PATH)
  @ApiOkResponse({ type: CustomerCreditDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  restoreExpired(
    @Param(CREDIT_CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Body() body: RestoreExpiredReqDto,
  ): Promise<CustomerCreditDto> {
    return this.walletService.restoreExpired(customerId, body)
  }
}
