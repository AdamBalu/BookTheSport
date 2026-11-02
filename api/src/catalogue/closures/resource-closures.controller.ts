import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { GetPaginatedDto, Paginator } from '../../common/dto/paginator.dto'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { createPaginatedDto } from '../../utils/paginator.utils'
import { CLOSURE_PARAM, IMPACT_PATH, RESOURCE_CLOSURES_TAG } from '../config'
import {
  ClosureImpactDto,
  ClosureImpactQueryDto,
  ResourceClosureDto,
  ResourceClosureQueryDto,
  SaveResourceClosureDto,
} from './resource-closures.dto'
import { ResourceClosuresService } from './resource-closures.service'

const CLOSURE_PATH = `:${CLOSURE_PARAM}`

/** RES-2 / RES-7: reception reads the closures (calendar, desk); the centre admin manages them (design §4, §6). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(RESOURCE_CLOSURES_TAG)
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller(RESOURCE_CLOSURES_TAG)
export class ResourceClosuresController {
  constructor(private readonly resourceClosuresService: ResourceClosuresService) {}

  /** Ordered by `startsAt`. */
  @Get()
  @ApiOkResponse({ type: GetPaginatedDto(ResourceClosureDto) })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  async getAll(@Query() query: ResourceClosureQueryDto): Promise<Paginator<ResourceClosureDto>> {
    const { data, total } = await this.resourceClosuresService.getAll(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Get(IMPACT_PATH)
  @ApiOkResponse({ type: ClosureImpactDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  getImpact(@Query() query: ClosureImpactQueryDto): Promise<ClosureImpactDto> {
    return this.resourceClosuresService.getImpact(query)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post()
  @ApiCreatedResponse({ type: ResourceClosureDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@Body() body: SaveResourceClosureDto): Promise<ResourceClosureDto> {
    return this.resourceClosuresService.create(body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Patch(CLOSURE_PATH)
  @ApiOkResponse({ type: ResourceClosureDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  update(
    @Param(CLOSURE_PARAM, ParseUUIDPipe) closureId: string,
    @Body() body: SaveResourceClosureDto,
  ): Promise<ResourceClosureDto> {
    return this.resourceClosuresService.update(closureId, body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Delete(CLOSURE_PATH)
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(204)
  delete(@Param(CLOSURE_PARAM, ParseUUIDPipe) closureId: string): Promise<void> {
    return this.resourceClosuresService.delete(closureId)
  }
}
