import { Controller, Get, Param, ParseUUIDPipe, Query, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { GetPaginatedDto, Paginator } from '../../common/dto/paginator.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CUSTOMERS_TAG } from '../../customer/config'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { createPaginatedDto } from '../../utils/paginator.utils'
import { BOOKINGS_PATH, CUSTOMER_DESK_TAG, CUSTOMER_PARAM } from '../config'
import { CustomerBookingDto, CustomerBookingsQuery } from './customer-card.dto'
import { CustomerCardService } from './customer-card.service'

/** CUS-2: the card's booking history dialog, upcoming or past, paged (ADR-0022). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CUSTOMER_DESK_TAG)
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller(CUSTOMERS_TAG)
@UseInterceptors(NoStoreInterceptor)
export class CustomerBookingsController {
  constructor(private readonly cards: CustomerCardService) {}

  @Access.staff(StaffRoleEnum.RECEPTION, { support: true })
  @Get(BOOKINGS_PATH)
  @ApiOkResponse({ type: GetPaginatedDto(CustomerBookingDto) })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  async getAll(
    @Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Query() query: CustomerBookingsQuery,
  ): Promise<Paginator<CustomerBookingDto>> {
    const { data, total } = await this.cards.getBookings(customerId, query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }
}
