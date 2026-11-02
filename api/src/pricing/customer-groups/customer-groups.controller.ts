import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common'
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
import { GetPaginatedDto, Paginator } from '../../common/dto/paginator.dto'
import { Needs } from '../../tenancy/needs.decorator'
import { createPaginatedDto } from '../../utils/paginator.utils'
import {
  ARCHIVE_PATH,
  CUSTOMER_GROUPS_PATH,
  CUSTOMER_GROUPS_TAG,
  GROUP_PARAM,
  IMPACT_PATH,
  PRICING_PATH,
  RESTORE_PATH,
} from '../config'
import {
  CreateCustomerGroupDto,
  CustomerGroupDto,
  CustomerGroupQueryDto,
  GroupValidityImpactDto,
  GroupValidityQueryDto,
  UpdateCustomerGroupDto,
} from './customer-groups.dto'
import { CustomerGroupsService } from './customer-groups.service'

const GROUP_PATH = `${CUSTOMER_GROUPS_PATH}/:${GROUP_PARAM}`

/** PRC-3 / XC-26: reception reads the groups (customer card, desk), the centre admin manages them (design §4). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CUSTOMER_GROUPS_TAG)
@Needs.core()
@Controller(PRICING_PATH)
export class CustomerGroupsController {
  constructor(private readonly customerGroupsService: CustomerGroupsService) {}

  @Get(CUSTOMER_GROUPS_PATH)
  @ApiOkResponse({ type: GetPaginatedDto(CustomerGroupDto) })
  async getAll(@Query() query: CustomerGroupQueryDto): Promise<Paginator<CustomerGroupDto>> {
    const { data, total } = await this.customerGroupsService.getAll(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @Get(GROUP_PATH)
  @ApiOkResponse({ type: CustomerGroupDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  get(@Param(GROUP_PARAM, ParseUUIDPipe) groupId: string): Promise<CustomerGroupDto> {
    return this.customerGroupsService.get(groupId)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(CUSTOMER_GROUPS_PATH)
  @ApiCreatedResponse({ type: CustomerGroupDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@Body() body: CreateCustomerGroupDto): Promise<CustomerGroupDto> {
    return this.customerGroupsService.create(body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Patch(GROUP_PATH)
  @ApiOkResponse({ type: CustomerGroupDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  update(
    @Param(GROUP_PARAM, ParseUUIDPipe) groupId: string,
    @Body() body: UpdateCustomerGroupDto,
  ): Promise<CustomerGroupDto> {
    return this.customerGroupsService.update(groupId, body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Get(`${GROUP_PATH}/${IMPACT_PATH}`)
  @ApiOkResponse({ type: GroupValidityImpactDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  impact(
    @Param(GROUP_PARAM, ParseUUIDPipe) groupId: string,
    @Query() query: GroupValidityQueryDto,
  ): Promise<GroupValidityImpactDto> {
    return this.customerGroupsService.impact(groupId, query)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(`${GROUP_PATH}/${ARCHIVE_PATH}`)
  @ApiOkResponse({ type: CustomerGroupDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  archive(@Param(GROUP_PARAM, ParseUUIDPipe) groupId: string): Promise<CustomerGroupDto> {
    return this.customerGroupsService.archive(groupId)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(`${GROUP_PATH}/${RESTORE_PATH}`)
  @ApiOkResponse({ type: CustomerGroupDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  restore(@Param(GROUP_PARAM, ParseUUIDPipe) groupId: string): Promise<CustomerGroupDto> {
    return this.customerGroupsService.restore(groupId)
  }
}
