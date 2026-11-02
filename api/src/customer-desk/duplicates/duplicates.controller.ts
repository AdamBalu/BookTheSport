import { Body, Controller, Get, HttpCode, Post, Query, UseInterceptors } from '@nestjs/common'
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
import { GetPaginatedDto, Paginator } from '../../common/dto/paginator.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CUSTOMERS_TAG } from '../../customer/config'
import { Needs } from '../../tenancy/needs.decorator'
import { createPaginatedDto } from '../../utils/paginator.utils'
import { CUSTOMER_DESK_TAG, DISMISSALS_PATH, DUPLICATES_PATH } from '../config'
import { DismissDuplicateReqDto, DuplicatePairDto, DuplicatesQuery } from './duplicates.dto'
import { CustomerDuplicatesService } from './duplicates.service'

/** CUS-4 (customers design §4.1): the centre's possible duplicates and "not the same person" dismissals. */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CUSTOMER_DESK_TAG)
@Needs.core()
@Controller(CUSTOMERS_TAG)
@UseInterceptors(NoStoreInterceptor)
export class CustomerDuplicatesController {
  constructor(private readonly duplicates: CustomerDuplicatesService) {}

  @Get(DUPLICATES_PATH)
  @ApiOkResponse({ type: GetPaginatedDto(DuplicatePairDto) })
  @ApiBadRequestResponse({ type: ErrorDto })
  async getAll(@Query() query: DuplicatesQuery): Promise<Paginator<DuplicatePairDto>> {
    const { data, total } = await this.duplicates.getAll(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @Post(DISMISSALS_PATH)
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(204)
  dismiss(@Body() body: DismissDuplicateReqDto): Promise<void> {
    return this.duplicates.dismiss(body)
  }
}
