import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, StreamableFile } from '@nestjs/common'
import { ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { GetPaginatedDto, Paginator } from '../../common/dto/paginator.dto'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { createPaginatedDto } from '../../utils/paginator.utils'
import { BookingErrorResponses } from '../booking-error-responses'
import { BOOKING_PARAM, CALENDAR_PATH, CANCEL_PATH, MY_BOOKINGS_PATH, MY_BOOKINGS_TAG } from '../config'
import { CancelBookingDto, MyBookingDto, MyBookingsQuery, MyBookingSummaryDto } from './my-bookings.dto'
import { MyBookingsService } from './my-bookings.service'

const BOOKING_ID_PATH = `:${BOOKING_PARAM}`

/** Design §5.3: the customer's own bookings, their cancellation and calendar export (BKG-6, BKG-11, CHK-1). */
@Access.signedIn()
@ApiTags(MY_BOOKINGS_TAG)
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller(MY_BOOKINGS_PATH)
export class MyBookingsController {
  constructor(private readonly myBookingsService: MyBookingsService) {}

  @Get()
  @ApiOkResponse({ type: GetPaginatedDto(MyBookingSummaryDto) })
  @BookingErrorResponses()
  async getAll(@Query() query: MyBookingsQuery): Promise<Paginator<MyBookingSummaryDto>> {
    const { data, total } = await this.myBookingsService.getAll(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @Get(BOOKING_ID_PATH)
  @ApiOkResponse({ type: MyBookingDto })
  @BookingErrorResponses()
  get(@Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string): Promise<MyBookingDto> {
    return this.myBookingsService.get(bookingId)
  }

  @Post(`${BOOKING_ID_PATH}/${CANCEL_PATH}`)
  @ApiOkResponse({ type: MyBookingDto })
  @BookingErrorResponses()
  @HttpCode(200)
  cancel(
    @Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string,
    @Body() body: CancelBookingDto,
  ): Promise<MyBookingDto> {
    return this.myBookingsService.cancel(bookingId, body)
  }

  @Get(`${BOOKING_ID_PATH}/${CALENDAR_PATH}`)
  @ApiProduces('text/calendar')
  @ApiOkResponse({ schema: { type: 'string' } })
  @BookingErrorResponses()
  getCalendar(@Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string): Promise<StreamableFile> {
    return this.myBookingsService.getCalendar(bookingId)
  }
}
