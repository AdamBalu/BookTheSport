import { Body, Controller, Get, HttpCode, Post, Query, UseInterceptors } from '@nestjs/common'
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
import { ARRIVALS_PATH, CHECK_IN_TAG, CHECK_INS_PATH, LOOKUP_PATH, RECEPTION_PATH } from '../config'
import { ArrivalsService } from './arrivals.service'
import { ArrivalsDto, ArrivalsQuery, CheckInLookupDto, CheckInViewDto } from './check-in.dto'
import { CheckInLookupService } from './check-in-lookup.service'

/**
 * Check-in design §4.1 (CHK-2, XC-16): the desk's lookup by code or id and the arrivals list. Reception and up; no
 * support route. The literal `check-ins/*` routes live here, apart from `reception/bookings/:bookingId`, so no literal
 * segment reaches `ParseUUIDPipe`. QR tokens travel in bodies only. Every answer is `no-store`: it carries names.
 */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CHECK_IN_TAG)
@Controller(`${RECEPTION_PATH}/${CHECK_INS_PATH}`)
@UseInterceptors(NoStoreInterceptor)
export class CheckInController {
  constructor(
    private readonly lookups: CheckInLookupService,
    private readonly arrivals: ArrivalsService,
  ) {}

  @Post(LOOKUP_PATH)
  @ApiOkResponse({ type: CheckInViewDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  @HttpCode(200)
  lookup(@Body() body: CheckInLookupDto): Promise<CheckInViewDto> {
    return this.lookups.lookup(body)
  }

  @Get(ARRIVALS_PATH)
  @ApiOkResponse({ type: ArrivalsDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  getArrivals(@Query() query: ArrivalsQuery): Promise<ArrivalsDto> {
    return this.arrivals.getAll(query)
  }
}
