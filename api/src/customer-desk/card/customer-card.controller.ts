import { Controller, Get, Param, ParseUUIDPipe, UseInterceptors } from '@nestjs/common'
import { ApiConflictResponse, ApiNotFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CUSTOMERS_TAG } from '../../customer/config'
import { Needs } from '../../tenancy/needs.decorator'
import { CARD_PATH, CUSTOMER_DESK_TAG, CUSTOMER_PARAM } from '../config'
import { CustomerCardDto } from './customer-card.dto'
import { CustomerCardService } from './customer-card.service'

/** CUS-2: the customer card (customers design §4.1); an unknown or another centre's id → 404, a merged one → 409. */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CUSTOMER_DESK_TAG)
@Needs.core()
@Controller(CUSTOMERS_TAG)
@UseInterceptors(NoStoreInterceptor)
export class CustomerCardController {
  constructor(private readonly cards: CustomerCardService) {}

  @Access.staff(StaffRoleEnum.RECEPTION, { support: true })
  @Get(CARD_PATH)
  @ApiOkResponse({ type: CustomerCardDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  get(@Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string): Promise<CustomerCardDto> {
    return this.cards.get(customerId)
  }
}
