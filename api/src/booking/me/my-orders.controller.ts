import { Controller, Get, Param, ParseUUIDPipe, StreamableFile } from '@nestjs/common'
import { ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { BookingErrorResponses } from '../booking-error-responses'
import { CALENDAR_PATH, MY_BOOKINGS_TAG, MY_ORDERS_PATH, ORDER_PARAM } from '../config'
import { MyOrderDto } from './my-bookings.dto'
import { MyBookingsService } from './my-bookings.service'
import { MyOrdersService } from './my-orders.service'

/**
 * Design §18.3, §18.6: the customer's own multi-court order, as the confirmed page reads it and as one calendar file
 * (BKG-11). Another customer's, a foreign or an unknown order → 404 (XC-3).
 */
@Access.signedIn()
@ApiTags(MY_BOOKINGS_TAG)
@Needs.core()
@Controller(MY_ORDERS_PATH)
export class MyOrdersController {
  constructor(
    private readonly myBookingsService: MyBookingsService,
    private readonly myOrdersService: MyOrdersService,
  ) {}

  @Get(`:${ORDER_PARAM}`)
  @ApiOkResponse({ type: MyOrderDto })
  @BookingErrorResponses()
  get(@Param(ORDER_PARAM, ParseUUIDPipe) orderId: string): Promise<MyOrderDto> {
    return this.myOrdersService.get(orderId)
  }

  @Needs.all(CentreModuleEnum.RESERVATIONS)
  @Get(`:${ORDER_PARAM}/${CALENDAR_PATH}`)
  @ApiProduces('text/calendar')
  @ApiOkResponse({ schema: { type: 'string' } })
  @BookingErrorResponses()
  getCalendar(@Param(ORDER_PARAM, ParseUUIDPipe) orderId: string): Promise<StreamableFile> {
    return this.myBookingsService.getOrderCalendar(orderId)
  }
}
