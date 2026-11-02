import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseInterceptors } from '@nestjs/common'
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
  ARRIVALS_PATH,
  BOOKING_PARAM,
  BOOKINGS_PATH,
  CHECK_IN_PATH,
  CHECK_IN_TAG,
  CHECK_INS_PATH,
  LOOKUP_PATH,
  RECEPTION_PATH,
  UNDO_PATH,
  UNRESOLVED_CARDS_PATH,
} from '../config'
import { ArrivalsService } from './arrivals.service'
import {
  ArrivalsDto,
  ArrivalsQuery,
  CheckInDto,
  CheckInLookupDto,
  CheckInViewDto,
  UndoCheckInDto,
} from './check-in.dto'
import { CheckInService } from './check-in.service'
import { CheckInLookupService } from './check-in-lookup.service'

/**
 * Check-in design §4.1 (CHK-2, CHK-3, XC-16): the desk's lookup by code or id, the arrivals list, the check-in and its
 * undo. Reception and up; no support route. The literal `check-ins/*` routes stay apart from
 * `bookings/:bookingId/check-in`, so no literal segment reaches `ParseUUIDPipe`. QR tokens travel in bodies only. Every
 * answer is `no-store`: it carries names.
 */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CHECK_IN_TAG)
@Needs.all(CentreModuleEnum.RESERVATIONS, CentreModuleEnum.CHECK_IN)
@Controller(RECEPTION_PATH)
@UseInterceptors(NoStoreInterceptor)
export class CheckInController {
  constructor(
    private readonly lookups: CheckInLookupService,
    private readonly arrivals: ArrivalsService,
    private readonly checkIns: CheckInService,
  ) {}

  @Post(`${CHECK_INS_PATH}/${LOOKUP_PATH}`)
  @ApiOkResponse({ type: CheckInViewDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  @HttpCode(200)
  lookup(@Body() body: CheckInLookupDto): Promise<CheckInViewDto> {
    return this.lookups.lookup(body)
  }

  @Get(`${CHECK_INS_PATH}/${ARRIVALS_PATH}`)
  @ApiOkResponse({ type: ArrivalsDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  getArrivals(@Query() query: ArrivalsQuery): Promise<ArrivalsDto> {
    return this.arrivals.getAll(query)
  }

  @Get(`${CHECK_INS_PATH}/${UNRESOLVED_CARDS_PATH}`)
  @ApiOkResponse({ type: ArrivalsDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  getUnresolvedCards(): Promise<ArrivalsDto> {
    return this.arrivals.getUnresolvedCards()
  }

  @Post(`${BOOKINGS_PATH}/:${BOOKING_PARAM}/${CHECK_IN_PATH}`)
  @ApiOkResponse({ type: CheckInViewDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  @HttpCode(200)
  checkIn(@Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string, @Body() body: CheckInDto): Promise<CheckInViewDto> {
    return this.checkIns.checkIn(bookingId, body)
  }

  @Post(`${BOOKINGS_PATH}/:${BOOKING_PARAM}/${CHECK_IN_PATH}/${UNDO_PATH}`)
  @ApiOkResponse({ type: CheckInViewDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  @HttpCode(200)
  undo(@Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string, @Body() body: UndoCheckInDto): Promise<CheckInViewDto> {
    return this.checkIns.undo(bookingId, body)
  }
}
