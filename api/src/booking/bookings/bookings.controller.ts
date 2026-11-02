import { Body, Controller, Delete, Get, HttpCode, Ip, Param, ParseUUIDPipe, Post } from '@nestjs/common'
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { CodeRoute } from '../../products/codes/code-route'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { BookingErrorResponses } from '../booking-error-responses'
import {
  BOOKINGS_PATH,
  BOOKINGS_TAG,
  CONFIRM_PATH,
  DEFERRED_RELEASE_PATH,
  HOLD_PATH,
  ORDER_PARAM,
  ORDERS_PATH,
} from '../config'
import { MyOrderDto } from '../me/my-bookings.dto'
import { ConfirmOrderDto, CreateHoldDto, HeldOrderDto } from './bookings.dto'
import { BookingsService } from './bookings.service'

const ORDER_ID_PATH = `${ORDERS_PATH}/:${ORDER_PARAM}`

/**
 * Design §5.2, §18.3: a customer holds a time on one or more courts as one order, reloads it at checkout, confirms it
 * with pay later or lets it go (BKG-2, BKG-4, XC-12). Every order route is own-only (another one → 404, XC-3).
 */
@Access.signedIn()
@ApiTags(BOOKINGS_TAG)
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller(BOOKINGS_PATH)
export class BookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Post()
  @ApiCreatedResponse({ type: HeldOrderDto })
  @BookingErrorResponses()
  @HttpCode(201)
  hold(@Body() body: CreateHoldDto): Promise<HeldOrderDto> {
    return this.bookingsService.hold(body)
  }

  @Get(ORDER_ID_PATH)
  @ApiOkResponse({ type: HeldOrderDto })
  @BookingErrorResponses()
  getOrder(@Param(ORDER_PARAM, ParseUUIDPipe) orderId: string): Promise<HeldOrderDto> {
    return this.bookingsService.getOrder(orderId)
  }

  @CodeRoute()
  @Post(`${ORDER_ID_PATH}/${CONFIRM_PATH}`)
  @ApiOkResponse({ type: MyOrderDto })
  @BookingErrorResponses()
  @HttpCode(200)
  confirm(
    @Param(ORDER_PARAM, ParseUUIDPipe) orderId: string,
    @Body() body: ConfirmOrderDto,
    @Ip() ip: string,
  ): Promise<MyOrderDto> {
    return this.bookingsService.confirm(orderId, body, ip)
  }

  @Delete(`${ORDER_ID_PATH}/${HOLD_PATH}`)
  @ApiNoContentResponse()
  @BookingErrorResponses()
  @HttpCode(204)
  release(@Param(ORDER_PARAM, ParseUUIDPipe) orderId: string): Promise<void> {
    return this.bookingsService.release(orderId)
  }

  @Post(`${ORDER_ID_PATH}/${HOLD_PATH}/${DEFERRED_RELEASE_PATH}`)
  @ApiNoContentResponse()
  @BookingErrorResponses()
  @HttpCode(204)
  deferRelease(@Param(ORDER_PARAM, ParseUUIDPipe) orderId: string): Promise<void> {
    return this.bookingsService.deferRelease(orderId)
  }
}
