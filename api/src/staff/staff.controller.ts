import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common'
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'
import { Request } from 'express'

import { Access } from '../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../auth/authorization/staff-role.enum'
import { ErrorDto } from '../common/dto/error.dto'
import { GetPaginatedDto, Paginator } from '../common/dto/paginator.dto'
import { ManualTenantTransaction } from '../tenancy/manual-tenant-transaction.decorator'
import { createPaginatedDto } from '../utils/paginator.utils'
import { INVITATION_PATH, STAFF_MEMBER_PARAM, STAFF_TAG } from './config'
import { InviteStaffDto, StaffMemberDto, StaffQueryDto, UpdateStaffDto } from './staff.dto'
import { StaffService } from './staff.service'

const STAFF_MEMBER_PATH = `:${STAFF_MEMBER_PARAM}`

/**
 * The address the request came in on (a centre host: CentreGuard resolved it), with a trailing slash: the setup
 * e-mail's link returns there. Keycloak only accepts it when it is one of the web client's redirect URIs.
 */
const centreOrigin = (req: Request): string => `${req.protocol}://${req.get('host') ?? req.hostname}/`

/** ADM-2: the centre admin manages the staff of their centre (design §6). */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(STAFF_TAG)
@Controller(STAFF_TAG)
export class StaffController {
  constructor(private readonly staffService: StaffService) {}

  @Get()
  @ApiOkResponse({ type: GetPaginatedDto(StaffMemberDto) })
  async getAll(@Query() query: StaffQueryDto): Promise<Paginator<StaffMemberDto>> {
    const { data, total } = await this.staffService.getAll(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  /** No request transaction: Keycloak is called between the database steps (ADR-0021 draft). */
  @ManualTenantTransaction()
  @Post()
  @ApiCreatedResponse({ type: StaffMemberDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@Body() body: InviteStaffDto, @Req() req: Request): Promise<StaffMemberDto> {
    return this.staffService.create(body, centreOrigin(req))
  }

  @Patch(STAFF_MEMBER_PATH)
  @ApiOkResponse({ type: StaffMemberDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  update(
    @Param(STAFF_MEMBER_PARAM, ParseUUIDPipe) staffMemberId: string,
    @Body() body: UpdateStaffDto,
  ): Promise<StaffMemberDto> {
    return this.staffService.update(staffMemberId, body)
  }

  @ManualTenantTransaction()
  @Post(`${STAFF_MEMBER_PATH}/${INVITATION_PATH}`)
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  @HttpCode(204)
  resendInvitation(
    @Param(STAFF_MEMBER_PARAM, ParseUUIDPipe) staffMemberId: string,
    @Req() req: Request,
  ): Promise<void> {
    return this.staffService.resendInvitation(staffMemberId, centreOrigin(req))
  }
}
