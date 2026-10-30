import {
  applyDecorators,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseInterceptors,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import {
  BOOKING_PARAM,
  BOOKINGS_PATH,
  CANCEL_PATH,
  NO_SHOW_PATH,
  RECEPTION_BOOKINGS_TAG,
  RECEPTION_PATH,
  SUMMARY_PATH,
} from '../config'
import { NoShowBookingDto, StaffCancelDto } from './booking-fees.dto'
import { BookingFeesService } from './booking-fees.service'
import { BookingHoverDto } from './booking-hover.dto'
import { BookingHoverService } from './booking-hover.service'
import { ReceptionBookingDto } from './reception-booking.dto'
import { ReceptionBookingsService } from './reception-bookings.service'

const BOOKING_ID_PATH = `:${BOOKING_PARAM}`

/** A panel action answers the panel; 403 for a waiver or a refund the staff member may not give, 409 for its rules. */
const DeskActionResponses = () =>
  applyDecorators(
    ApiOkResponse({ type: ReceptionBookingDto }),
    ApiBadRequestResponse({ type: ErrorDto }),
    ApiForbiddenResponse({ type: ErrorDto }),
    ApiNotFoundResponse({ type: ErrorDto }),
    ApiConflictResponse({ type: ErrorDto }),
    ApiServiceUnavailableResponse({ type: ErrorDto }),
  )

/**
 * Reception-calendar design §4.1 (CAL-2, XC-16, BKG-9): the booking panel and the hover card, each a logged
 * personal-data view, and the panel's no-show and cancel actions. Reception and up; no support route. Registered after `DeskBookingsController`, so its literal `pay-later`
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
    private readonly fees: BookingFeesService,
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

  @Post(`${BOOKING_ID_PATH}/${NO_SHOW_PATH}`)
  @DeskActionResponses()
  @HttpCode(200)
  noShow(
    @Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string,
    @Body() body: NoShowBookingDto,
  ): Promise<ReceptionBookingDto> {
    return this.fees.noShow(bookingId, body)
  }

  // `waiveFee: true` is the centre admin's (403 FORBIDDEN for reception), checked by the service: one route for both.
  @Post(`${BOOKING_ID_PATH}/${CANCEL_PATH}`)
  @DeskActionResponses()
  @HttpCode(200)
  cancel(
    @Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string,
    @Body() body: StaffCancelDto,
  ): Promise<ReceptionBookingDto> {
    return this.fees.cancel(bookingId, body)
  }
}
