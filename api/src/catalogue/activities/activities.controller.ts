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
import { ACTIVITIES_PATH, ACTIVITY_PARAM, ARCHIVE_PATH, CATALOGUE_TAG, RESTORE_PATH } from '../config'
import { ActivityDto, ActivityQueryDto, CreateActivityDto, UpdateActivityDto } from './activities.dto'
import { ActivitiesService } from './activities.service'

const ACTIVITY_PATH = `${ACTIVITIES_PATH}/:${ACTIVITY_PARAM}`

/** RES-1 / RES-4 / BKG-14: reception reads the activities, the centre admin manages them (design §4). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CATALOGUE_TAG)
@Needs.core()
@Controller(CATALOGUE_TAG)
export class ActivitiesController {
  constructor(private readonly activitiesService: ActivitiesService) {}

  @Get(ACTIVITIES_PATH)
  @ApiOkResponse({ type: GetPaginatedDto(ActivityDto) })
  async getAll(@Query() query: ActivityQueryDto): Promise<Paginator<ActivityDto>> {
    const { data, total } = await this.activitiesService.getAll(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @Get(ACTIVITY_PATH)
  @ApiOkResponse({ type: ActivityDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  get(@Param(ACTIVITY_PARAM, ParseUUIDPipe) activityId: string): Promise<ActivityDto> {
    return this.activitiesService.get(activityId)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(ACTIVITIES_PATH)
  @ApiCreatedResponse({ type: ActivityDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@Body() body: CreateActivityDto): Promise<ActivityDto> {
    return this.activitiesService.create(body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Patch(ACTIVITY_PATH)
  @ApiOkResponse({ type: ActivityDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  update(
    @Param(ACTIVITY_PARAM, ParseUUIDPipe) activityId: string,
    @Body() body: UpdateActivityDto,
  ): Promise<ActivityDto> {
    return this.activitiesService.update(activityId, body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(`${ACTIVITY_PATH}/${ARCHIVE_PATH}`)
  @ApiOkResponse({ type: ActivityDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  archive(@Param(ACTIVITY_PARAM, ParseUUIDPipe) activityId: string): Promise<ActivityDto> {
    return this.activitiesService.archive(activityId)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(`${ACTIVITY_PATH}/${RESTORE_PATH}`)
  @ApiOkResponse({ type: ActivityDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  restore(@Param(ACTIVITY_PARAM, ParseUUIDPipe) activityId: string): Promise<ActivityDto> {
    return this.activitiesService.restore(activityId)
  }
}
