import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Put, Query } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { Needs } from '../../tenancy/needs.decorator'
import { OPENING_HOURS_TAG, SCHEDULE_PARAM, SCHEDULES_PATH } from '../config'
import { OpeningScheduleQueryDto, OpeningSchedulesDto, SaveOpeningScheduleDto } from './opening-schedules.dto'
import { OpeningSchedulesService } from './opening-schedules.service'

/** RES-2: reception reads the weekly hours (calendar, desk booking); the centre admin changes them (design §4). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(OPENING_HOURS_TAG)
@Needs.core()
@Controller(OPENING_HOURS_TAG)
export class OpeningSchedulesController {
  constructor(private readonly openingSchedulesService: OpeningSchedulesService) {}

  @Get(SCHEDULES_PATH)
  @ApiOkResponse({ type: OpeningSchedulesDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  getAll(@Query() query: OpeningScheduleQueryDto): Promise<OpeningSchedulesDto> {
    return this.openingSchedulesService.getAll(query)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Put(SCHEDULES_PATH)
  @ApiOkResponse({ type: OpeningSchedulesDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  save(@Body() body: SaveOpeningScheduleDto): Promise<OpeningSchedulesDto> {
    return this.openingSchedulesService.save(body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Delete(`${SCHEDULES_PATH}/:${SCHEDULE_PARAM}`)
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(204)
  delete(@Param(SCHEDULE_PARAM, ParseUUIDPipe) scheduleId: string): Promise<void> {
    return this.openingSchedulesService.delete(scheduleId)
  }
}
