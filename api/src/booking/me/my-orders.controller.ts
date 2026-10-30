import { Controller, Get, Param, ParseUUIDPipe, StreamableFile } from '@nestjs/common'
import { ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { BookingErrorResponses } from '../booking-error-responses'
import { CALENDAR_PATH, MY_BOOKINGS_TAG, MY_ORDERS_PATH, ORDER_PARAM } from '../config'
import { MyBookingsService } from './my-bookings.service'

/** Design §18.3, §18.6: the customer's own multi-court order, as one calendar file (BKG-11). */
@Access.signedIn()
@ApiTags(MY_BOOKINGS_TAG)
@Controller(MY_ORDERS_PATH)
export class MyOrdersController {
  constructor(private readonly myBookingsService: MyBookingsService) {}

  @Get(`:${ORDER_PARAM}/${CALENDAR_PATH}`)
  @ApiProduces('text/calendar')
  @ApiOkResponse({ schema: { type: 'string' } })
  @BookingErrorResponses()
  getCalendar(@Param(ORDER_PARAM, ParseUUIDPipe) orderId: string): Promise<StreamableFile> {
    return this.myBookingsService.getOrderCalendar(orderId)
  }
}
