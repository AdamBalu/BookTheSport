import { Body, Controller, Delete, HttpCode, Param, ParseUUIDPipe, Post, Put, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNoContentResponse,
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
import { CustomerBlockDto, CustomerLimitDto } from '../card/customer-card.dto'
import { BLOCK_PATH, BOOKING_LIMIT_LIFT_PATH, CUSTOMER_DESK_TAG, CUSTOMER_PARAM, PAY_LATER_PATH } from '../config'
import { BlockCustomerReqDto, PayLaterDto, PayLaterReqDto } from './customer-standing.dto'
import { CustomerStandingService } from './customer-standing.service'

/** CUS-7, BKG-7, BKG-5: the block, the limit lift and trusted pay later on the customer card (customers design §2.5). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CUSTOMER_DESK_TAG)
@Needs.core()
@Controller(CUSTOMERS_TAG)
@UseInterceptors(NoStoreInterceptor)
export class CustomerStandingController {
  constructor(private readonly standing: CustomerStandingService) {}

  @Put(BLOCK_PATH)
  @ApiOkResponse({ type: CustomerBlockDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  block(
    @Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Body() body: BlockCustomerReqDto,
  ): Promise<CustomerBlockDto> {
    return this.standing.block(customerId, body)
  }

  @Delete(BLOCK_PATH)
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(204)
  unblock(@Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string): Promise<void> {
    return this.standing.unblock(customerId)
  }

  @Needs.all(CentreModuleEnum.RESERVATIONS)
  @Post(BOOKING_LIMIT_LIFT_PATH)
  @ApiOkResponse({ type: CustomerLimitDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  liftBookingLimit(@Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string): Promise<CustomerLimitDto> {
    return this.standing.liftBookingLimit(customerId)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Needs.all(CentreModuleEnum.RESERVATIONS)
  @Put(PAY_LATER_PATH)
  @ApiOkResponse({ type: PayLaterDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  setPayLater(
    @Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Body() body: PayLaterReqDto,
  ): Promise<PayLaterDto> {
    return this.standing.setPayLater(customerId, body)
  }
}
