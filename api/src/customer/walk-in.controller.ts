import { Body, Controller, HttpCode, Post } from '@nestjs/common'
import { ApiBadRequestResponse, ApiConflictResponse, ApiCreatedResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../auth/authorization/staff-role.enum'
import { ErrorDto } from '../common/dto/error.dto'
import { CUSTOMERS_TAG, WALK_IN_PATH } from './config'
import { CreateWalkInDto, WalkInCustomerDto } from './walk-in.dto'
import { WalkInService } from './walk-in.service'

@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CUSTOMERS_TAG)
@Controller(CUSTOMERS_TAG)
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
