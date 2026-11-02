import { Body, Controller, Get, HttpCode, Param, ParseEnumPipe, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { ErrorDto } from '../../common/dto/error.dto'
import { GetPaginatedDto, Paginator } from '../../common/dto/paginator.dto'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { CentreScope } from '../../tenancy/centre-scope.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { createPaginatedDto } from '../../utils/paginator.utils'
import { PLATFORM_TAG } from '../config'
import { PlatformCentreModulesDto, PutCentreModuleReqDto } from './centre-modules.dto'
import { CentreModulesService } from './centre-modules.service'
import {
  ADMIN_INVITATION_PATH,
  ADMIN_TWO_FACTOR_RESET_PATH,
  CENTRE_PARAM,
  CENTRES_PATH,
  MODULE_PARAM,
  MODULES_PATH,
  REACTIVATE_PATH,
  SUMMARY_PATH,
  SUSPEND_PATH,
} from './config'
import {
  AdminInvitationDto,
  CreateCentreDto,
  PlatformCentreDto,
  PlatformCentreQueryDto,
  PlatformCentreSummaryDto,
} from './platform-centre.dto'
import { PlatformCentresService } from './platform-centres.service'

const CENTRE_PATH = `${CENTRES_PATH}/:${CENTRE_PARAM}`

/** PLT-1 / PLT-2: the platform admin creates, lists, suspends and reactivates centres (design §7). */
@CentreScope('none')
@Access.platformAdmin()
@ApiTags(PLATFORM_TAG)
@ApiForbiddenResponse({ type: ErrorDto })
@ApiNotFoundResponse({ type: ErrorDto })
@Needs.core()
@Controller(PLATFORM_TAG)
export class PlatformCentresController {
  constructor(
    private readonly centres: PlatformCentresService,
    private readonly modules: CentreModulesService,
  ) {}

  @Get(CENTRES_PATH)
  @ApiOkResponse({ type: GetPaginatedDto(PlatformCentreDto) })
  async getAll(@Query() query: PlatformCentreQueryDto): Promise<Paginator<PlatformCentreDto>> {
    const { data, total } = await this.centres.list(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @Get(`${CENTRES_PATH}/${SUMMARY_PATH}`)
  @ApiOkResponse({ type: PlatformCentreSummaryDto })
  getSummary(): Promise<PlatformCentreSummaryDto> {
    return this.centres.summary()
  }

  @Post(CENTRES_PATH)
  @ApiCreatedResponse({ type: PlatformCentreDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@Body() body: CreateCentreDto): Promise<PlatformCentreDto> {
    return this.centres.create(body)
  }

  @Post(`${CENTRE_PATH}/${SUSPEND_PATH}`)
  @ApiOkResponse({ type: PlatformCentreDto })
  @HttpCode(200)
  suspend(@Param(CENTRE_PARAM, ParseUUIDPipe) centreId: string): Promise<PlatformCentreDto> {
    return this.centres.suspend(centreId)
  }

  @Post(`${CENTRE_PATH}/${REACTIVATE_PATH}`)
  @ApiOkResponse({ type: PlatformCentreDto })
  @HttpCode(200)
  reactivate(@Param(CENTRE_PARAM, ParseUUIDPipe) centreId: string): Promise<PlatformCentreDto> {
    return this.centres.reactivate(centreId)
  }

  @Post(`${CENTRE_PATH}/${ADMIN_INVITATION_PATH}`)
  @ApiNoContentResponse()
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  @ApiTooManyRequestsResponse({ type: ErrorDto })
  @HttpCode(204)
  inviteAdmin(@Param(CENTRE_PARAM, ParseUUIDPipe) centreId: string, @Body() body: AdminInvitationDto): Promise<void> {
    return this.centres.inviteAdmin(centreId, body)
  }

  /** Design §2.4: a sole admin who lost the phone cannot call the centre's own reset. */
  @Post(`${CENTRE_PATH}/${ADMIN_TWO_FACTOR_RESET_PATH}`)
  @ApiNoContentResponse()
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  @ApiTooManyRequestsResponse({ type: ErrorDto })
  @HttpCode(204)
  resetAdminTwoFactor(
    @Param(CENTRE_PARAM, ParseUUIDPipe) centreId: string,
    @Body() body: AdminInvitationDto,
  ): Promise<void> {
    return this.centres.resetAdminTwoFactor(centreId, body)
  }

  @Get(`${CENTRE_PATH}/${MODULES_PATH}`)
  @ApiOkResponse({ type: PlatformCentreModulesDto })
  getModules(@Param(CENTRE_PARAM, ParseUUIDPipe) centreId: string): Promise<PlatformCentreModulesDto> {
    return this.modules.get(centreId)
  }

  /** Centre modules design §5: 409 while something is live or a rule would break; the same value writes nothing. */
  @Put(`${CENTRE_PATH}/${MODULES_PATH}/:${MODULE_PARAM}`)
  @ApiParam({ name: MODULE_PARAM, enum: CentreModuleEnum, enumName: 'CentreModule' })
  @ApiOkResponse({ type: PlatformCentreModulesDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  putModule(
    @Param(CENTRE_PARAM, ParseUUIDPipe) centreId: string,
    @Param(MODULE_PARAM, new ParseEnumPipe(CentreModuleEnum)) module: CentreModuleEnum,
    @Body() body: PutCentreModuleReqDto,
  ): Promise<PlatformCentreModulesDto> {
    return this.modules.put(centreId, module, body.enabled)
  }
}
