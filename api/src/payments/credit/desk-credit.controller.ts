import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CUSTOMERS_TAG } from '../../customer/config'
import {
  CREDIT_CUSTOMER_PARAM,
  CREDIT_TAG,
  CREDIT_TOP_UPS_PATH,
  CUSTOMER_CREDIT_RESTORE_PATH,
  RECEPTION_CUSTOMERS_PATH,
} from '../config'
import { DeskTopUpDto, DeskTopUpReqDto } from '../desk/desk-payments.dto'
import { DeskPaymentsService } from '../desk/desk-payments.service'
import { CustomerCreditDto, RestoreExpiredReqDto } from './credit.dto'
import { WalletService } from './wallet.service'

/** Credit design §4: credit money the reception moves. Support sees no money route in v1. */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CREDIT_TAG)
@UseInterceptors(NoStoreInterceptor)
@Controller(RECEPTION_CUSTOMERS_PATH)
export class DeskCreditController {
  constructor(private readonly deskPayments: DeskPaymentsService) {}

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
}

/** Credit design §2.8: what expiry took, put back by a centre admin. The only staff write that takes no money. */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(CREDIT_TAG)
@UseInterceptors(NoStoreInterceptor)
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
