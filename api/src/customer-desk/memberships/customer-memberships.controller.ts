import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UseInterceptors,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'
import { Response } from 'express'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { ParseInt32Pipe } from '../../common/validation/parse-int32.pipe'
import { CUSTOMERS_TAG } from '../../customer/config'
import { Needs } from '../../tenancy/needs.decorator'
import { CustomerMembershipDto } from '../card/customer-card.dto'
import { CUSTOMER_DESK_TAG, CUSTOMER_PARAM, GROUP_MEMBERSHIPS_PATH, MEMBERSHIP_PARAM, REVOKE_PATH } from '../config'
import { GrantedMembershipDto, GrantMembershipDto } from './customer-memberships.dto'
import { CustomerMembershipsService } from './customer-memberships.service'

/**
 * CUS-3, STU-1, PRC-3: grant, renew and revoke a customer's group membership at the desk (customers design §2.4).
 * Desk-verified groups for reception and up; manual groups for the centre admin (403 FORBIDDEN for reception).
 */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CUSTOMER_DESK_TAG)
@Needs.core()
@Controller(CUSTOMERS_TAG)
@UseInterceptors(NoStoreInterceptor)
export class CustomerMembershipsController {
  constructor(private readonly memberships: CustomerMembershipsService) {}

  /** 201 for a new membership; 200 with `renewed: true` when an existing one was prolonged. */
  @Post(GROUP_MEMBERSHIPS_PATH)
  @ApiCreatedResponse({ type: GrantedMembershipDto })
  @ApiOkResponse({ type: GrantedMembershipDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  async grant(
    @Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Body() body: GrantMembershipDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<GrantedMembershipDto> {
    const membership = await this.memberships.grant(customerId, body)
    if (membership.renewed) res.status(HttpStatus.OK)
    return membership
  }

  @Post(REVOKE_PATH)
  @ApiOkResponse({ type: CustomerMembershipDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  revoke(
    @Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Param(MEMBERSHIP_PARAM, ParseInt32Pipe) membershipId: number,
  ): Promise<CustomerMembershipDto> {
    return this.memberships.revoke(customerId, membershipId)
  }
}
