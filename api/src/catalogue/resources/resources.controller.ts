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
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { createPaginatedDto } from '../../utils/paginator.utils'
import { ARCHIVE_PATH, CATALOGUE_TAG, RESOURCE_PARAM, RESOURCES_PATH, RESTORE_PATH } from '../config'
import { CreateResourceDto, ResourceDto, ResourceQueryDto, UpdateResourceDto } from './resources.dto'
import { ResourcesService } from './resources.service'

const RESOURCE_PATH = `${RESOURCES_PATH}/:${RESOURCE_PARAM}`

/** RES-1 / RES-2 / RES-3 / RES-8: reception reads the resources, the centre admin manages them (design §4). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CATALOGUE_TAG)
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller(CATALOGUE_TAG)
export class ResourcesController {
  constructor(private readonly resourcesService: ResourcesService) {}

  @Get(RESOURCES_PATH)
  @ApiOkResponse({ type: GetPaginatedDto(ResourceDto) })
  @ApiNotFoundResponse({ type: ErrorDto })
  async getAll(@Query() query: ResourceQueryDto): Promise<Paginator<ResourceDto>> {
    const { data, total } = await this.resourcesService.getAll(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @Get(RESOURCE_PATH)
  @ApiOkResponse({ type: ResourceDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  get(@Param(RESOURCE_PARAM, ParseUUIDPipe) resourceId: string): Promise<ResourceDto> {
    return this.resourcesService.get(resourceId)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(RESOURCES_PATH)
  @ApiCreatedResponse({ type: ResourceDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@Body() body: CreateResourceDto): Promise<ResourceDto> {
    return this.resourcesService.create(body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Patch(RESOURCE_PATH)
  @ApiOkResponse({ type: ResourceDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  update(
    @Param(RESOURCE_PARAM, ParseUUIDPipe) resourceId: string,
    @Body() body: UpdateResourceDto,
  ): Promise<ResourceDto> {
    return this.resourcesService.update(resourceId, body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(`${RESOURCE_PATH}/${ARCHIVE_PATH}`)
  @ApiOkResponse({ type: ResourceDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  archive(@Param(RESOURCE_PARAM, ParseUUIDPipe) resourceId: string): Promise<ResourceDto> {
    return this.resourcesService.archive(resourceId)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(`${RESOURCE_PATH}/${RESTORE_PATH}`)
  @ApiOkResponse({ type: ResourceDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  restore(@Param(RESOURCE_PARAM, ParseUUIDPipe) resourceId: string): Promise<ResourceDto> {
    return this.resourcesService.restore(resourceId)
  }
}
