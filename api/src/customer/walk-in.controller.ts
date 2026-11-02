import { Body, Controller, HttpCode, Post, UseInterceptors } from '@nestjs/common'
import { ApiBadRequestResponse, ApiConflictResponse, ApiCreatedResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../auth/authorization/staff-role.enum'
import { ErrorDto } from '../common/dto/error.dto'
import { NoStoreInterceptor } from '../common/interceptors/no-store.interceptor'
import { Needs } from '../tenancy/needs.decorator'
import { CUSTOMERS_TAG, WALK_IN_PATH } from './config'
import { CreateWalkInDto, WalkInCustomerDto } from './walk-in.dto'
import { WalkInService } from './walk-in.service'

@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CUSTOMERS_TAG)
@Needs.core()
@Controller(CUSTOMERS_TAG)
// The answer carries the customer's contact (customers design §4.1: no customer data in a cache).
@UseInterceptors(NoStoreInterceptor)
export class WalkInController {
  constructor(private readonly walkIns: WalkInService) {}

  @Post(WALK_IN_PATH)
  @HttpCode(201)
  @ApiCreatedResponse({ type: WalkInCustomerDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  create(@Body() body: CreateWalkInDto): Promise<WalkInCustomerDto> {
    return this.walkIns.create(body)
  }
}
