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
import {
  ACTIVITIES_PATH,
  ACTIVITY_PARAM,
  ADD_ON_PARAM,
  ADD_ONS_PATH,
  ARCHIVE_PATH,
  CATALOGUE_TAG,
  RESTORE_PATH,
} from '../config'
import { AddOnDto, AddOnQueryDto, CreateAddOnDto, UpdateAddOnDto } from './add-ons.dto'
import { AddOnsService } from './add-ons.service'

const ACTIVITY_ADD_ONS_PATH = `${ACTIVITIES_PATH}/:${ACTIVITY_PARAM}/${ADD_ONS_PATH}`
const ADD_ON_PATH = `${ADD_ONS_PATH}/:${ADD_ON_PARAM}`

/** RES-5: an activity's add-ons; reception reads them, the centre admin manages them (design §4). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CATALOGUE_TAG)
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller(CATALOGUE_TAG)
export class AddOnsController {
  constructor(private readonly addOnsService: AddOnsService) {}

  @Get(ACTIVITY_ADD_ONS_PATH)
  @ApiOkResponse({ type: GetPaginatedDto(AddOnDto) })
  @ApiNotFoundResponse({ type: ErrorDto })
  async getAll(
    @Param(ACTIVITY_PARAM, ParseUUIDPipe) activityId: string,
    @Query() query: AddOnQueryDto,
  ): Promise<Paginator<AddOnDto>> {
    const { data, total } = await this.addOnsService.getAll(activityId, query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(ACTIVITY_ADD_ONS_PATH)
  @ApiCreatedResponse({ type: AddOnDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@Param(ACTIVITY_PARAM, ParseUUIDPipe) activityId: string, @Body() body: CreateAddOnDto): Promise<AddOnDto> {
    return this.addOnsService.create(activityId, body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Patch(ADD_ON_PATH)
  @ApiOkResponse({ type: AddOnDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  update(@Param(ADD_ON_PARAM, ParseUUIDPipe) addOnId: string, @Body() body: UpdateAddOnDto): Promise<AddOnDto> {
    return this.addOnsService.update(addOnId, body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(`${ADD_ON_PATH}/${ARCHIVE_PATH}`)
  @ApiOkResponse({ type: AddOnDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @HttpCode(200)
  archive(@Param(ADD_ON_PARAM, ParseUUIDPipe) addOnId: string): Promise<AddOnDto> {
    return this.addOnsService.archive(addOnId)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(`${ADD_ON_PATH}/${RESTORE_PATH}`)
  @ApiOkResponse({ type: AddOnDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  restore(@Param(ADD_ON_PARAM, ParseUUIDPipe) addOnId: string): Promise<AddOnDto> {
    return this.addOnsService.restore(addOnId)
  }
}
