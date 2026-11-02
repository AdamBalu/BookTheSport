import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { Needs } from '../../tenancy/needs.decorator'
import { APPROVE_PATH, DECLINE_PATH, GRANT_PARAM, SUPPORT_GRANTS_TAG, SUPPORT_REVOKE_PATH } from '../config'
import { ApproveSupportGrantReqDto, SupportGrantDto } from './support-grants.dto'
import { SupportGrantsService } from './support-grants.service'

/** XC-20 (customers design §4.1): the centre admin decides on platform support's requests for access. */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(SUPPORT_GRANTS_TAG)
@ApiForbiddenResponse({ type: ErrorDto })
@ApiNotFoundResponse({ type: ErrorDto })
@Needs.core()
@Controller(SUPPORT_GRANTS_TAG)
@UseInterceptors(NoStoreInterceptor)
export class SupportGrantsController {
  constructor(private readonly grants: SupportGrantsService) {}

  /** The latest 20 requests and grants, newest first. */
  @Get()
  @ApiOkResponse({ type: [SupportGrantDto] })
  getAll(): Promise<SupportGrantDto[]> {
    return this.grants.getAll()
  }

  @Post(APPROVE_PATH)
  @ApiOkResponse({ type: SupportGrantDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  approve(
    @Param(GRANT_PARAM, ParseUUIDPipe) grantId: string,
    @Body() body: ApproveSupportGrantReqDto,
  ): Promise<SupportGrantDto> {
    return this.grants.approve(grantId, body.hours)
  }

  @Post(DECLINE_PATH)
  @ApiOkResponse({ type: SupportGrantDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  decline(@Param(GRANT_PARAM, ParseUUIDPipe) grantId: string): Promise<SupportGrantDto> {
    return this.grants.decline(grantId)
  }

  @Post(SUPPORT_REVOKE_PATH)
  @ApiOkResponse({ type: SupportGrantDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  revoke(@Param(GRANT_PARAM, ParseUUIDPipe) grantId: string): Promise<SupportGrantDto> {
    return this.grants.revoke(grantId)
  }
}
