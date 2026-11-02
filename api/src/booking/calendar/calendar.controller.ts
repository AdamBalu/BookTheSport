import { applyDecorators, Controller, Get, Query, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import {
  ACTIVITIES_PATH,
  DAY_PATH,
  RECEPTION_CALENDAR_PATH,
  RECEPTION_CALENDAR_TAG,
  RECEPTION_PATH,
  STAMP_PATH,
  WEEK_PATH,
} from '../config'
import {
  CalendarStampDto,
  ReceptionActivityDto,
  ReceptionDayDto,
  ReceptionDayQuery,
  ReceptionWeekDto,
  ReceptionWeekQuery,
} from './calendar.dto'
import { CalendarService } from './calendar.service'

/** 400 (validation, RESOURCE_NOT_FOR_ACTIVITY), 404 (an unknown or foreign id), 409 (archived), 503 (suspended). */
const ViewErrors = () =>
  applyDecorators(
    ApiBadRequestResponse({ type: ErrorDto }),
    ApiNotFoundResponse({ type: ErrorDto }),
    ApiConflictResponse({ type: ErrorDto }),
    ApiServiceUnavailableResponse({ type: ErrorDto }),
  )

/**
 * Reception-calendar design §4.1 (CAL-1, CAL-4, CAL-5, CAL-7): the day of one activity, the week of one court and
 * their change stamps, which the web polls every 4 s (ADR draft B). Reception and up; no support route reaches the
 * calendar. Every answer is `no-store`: it carries bookers' names.
 */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(RECEPTION_CALENDAR_TAG)
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller(`${RECEPTION_PATH}/${RECEPTION_CALENDAR_PATH}`)
@UseInterceptors(NoStoreInterceptor)
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  @Get(ACTIVITIES_PATH)
  @ApiOkResponse({ type: [ReceptionActivityDto] })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  getActivities(): Promise<ReceptionActivityDto[]> {
    return this.calendar.getActivities()
  }

  @Get(DAY_PATH)
  @ApiOkResponse({ type: ReceptionDayDto })
  @ViewErrors()
  getDay(@Query() query: ReceptionDayQuery): Promise<ReceptionDayDto> {
    return this.calendar.getDay(query)
  }

  @Get(`${DAY_PATH}/${STAMP_PATH}`)
  @ApiOkResponse({ type: CalendarStampDto })
  @ViewErrors()
  getDayStamp(@Query() query: ReceptionDayQuery): Promise<CalendarStampDto> {
    return this.calendar.getDayStamp(query)
  }

  @Get(WEEK_PATH)
  @ApiOkResponse({ type: ReceptionWeekDto })
  @ViewErrors()
  getWeek(@Query() query: ReceptionWeekQuery): Promise<ReceptionWeekDto> {
    return this.calendar.getWeek(query)
  }

  @Get(`${WEEK_PATH}/${STAMP_PATH}`)
  @ApiOkResponse({ type: CalendarStampDto })
  @ViewErrors()
  getWeekStamp(@Query() query: ReceptionWeekQuery): Promise<CalendarStampDto> {
    return this.calendar.getWeekStamp(query)
  }
}
