import { Controller, Get, Param, ParseUUIDPipe, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { BOOKING_PARAM, BOOKINGS_PATH, RECEPTION_BOOKINGS_TAG, RECEPTION_PATH, SUMMARY_PATH } from '../config'
import { BookingHoverDto } from './booking-hover.dto'
import { BookingHoverService } from './booking-hover.service'
import { ReceptionBookingDto } from './reception-booking.dto'
import { ReceptionBookingsService } from './reception-bookings.service'

const BOOKING_ID_PATH = `:${BOOKING_PARAM}`

/**
 * Reception-calendar design §4.1 (CAL-2, XC-16): the booking panel and the hover card, each a logged personal-data
 * view. Reception and up; no support route. Registered after `DeskBookingsController`, so its literal `pay-later`
 * segment never reaches `ParseUUIDPipe`. Every answer is `no-store`: it carries the booker's name and phone.
 */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(RECEPTION_BOOKINGS_TAG)
@Controller(`${RECEPTION_PATH}/${BOOKINGS_PATH}`)
@UseInterceptors(NoStoreInterceptor)
export class ReceptionBookingsController {
  constructor(
    private readonly bookings: ReceptionBookingsService,
    private readonly hover: BookingHoverService,
  ) {}

  @Get(BOOKING_ID_PATH)
  @ApiOkResponse({ type: ReceptionBookingDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  get(@Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string): Promise<ReceptionBookingDto> {
    return this.bookings.get(bookingId)
  }

  @Get(`${BOOKING_ID_PATH}/${SUMMARY_PATH}`)
  @ApiOkResponse({ type: BookingHoverDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  summary(@Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string): Promise<BookingHoverDto> {
    return this.hover.summary(bookingId)
  }
}
