import { Body, Controller, Delete, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common'
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { BookingErrorResponses } from '../booking-error-responses'
import { BOOKING_PARAM, BOOKINGS_PATH, BOOKINGS_TAG, CONFIRM_PATH, HOLD_PATH } from '../config'
import { MyBookingDto } from '../me/my-bookings.dto'
import { ConfirmBookingDto, CreateHoldDto, HeldBookingDto } from './bookings.dto'
import { BookingsService } from './bookings.service'

const BOOKING_ID_PATH = `:${BOOKING_PARAM}`

/** Design §5.2: a customer holds a time, confirms it with pay later, or lets the hold go (BKG-2, BKG-4, XC-12). */
@Access.signedIn()
@ApiTags(BOOKINGS_TAG)
@Controller(BOOKINGS_PATH)
export class BookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Post()
  @ApiCreatedResponse({ type: HeldBookingDto })
  @BookingErrorResponses()
  @HttpCode(201)
  hold(@Body() body: CreateHoldDto): Promise<HeldBookingDto> {
    return this.bookingsService.hold(body)
  }

  @Post(`${BOOKING_ID_PATH}/${CONFIRM_PATH}`)
  @ApiOkResponse({ type: MyBookingDto })
  @BookingErrorResponses()
  @HttpCode(200)
  confirm(
    @Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string,
    @Body() body: ConfirmBookingDto,
  ): Promise<MyBookingDto> {
    return this.bookingsService.confirm(bookingId, body)
  }

  @Delete(`${BOOKING_ID_PATH}/${HOLD_PATH}`)
  @ApiNoContentResponse()
  @BookingErrorResponses()
  @HttpCode(204)
  release(@Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string): Promise<void> {
    return this.bookingsService.release(bookingId)
  }
}
