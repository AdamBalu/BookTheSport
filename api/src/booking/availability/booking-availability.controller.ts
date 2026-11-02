import { applyDecorators, Body, Controller, Get, HttpCode, Ip, Post, Query } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { ErrorDto } from '../../common/dto/error.dto'
import { pricedOrUnpriced, UnpricedQuoteDto } from '../../pricing/quotes/pricing-quote.service'
import { CodeRoute } from '../../products/codes/code-route'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import {
  ACTIVITIES_PATH,
  BOOKING_AVAILABILITY_TAG,
  BOOKING_PATH,
  DAY_PATH,
  DAYS_PATH,
  PRICE_PATH,
  SLOTS_PATH,
} from '../config'
import {
  BookingActivityDto,
  BookingDayDto,
  BookingDayQuery,
  BookingDaysDto,
  BookingDaysQuery,
  BookingPriceAnswerDto,
  BookingPriceRequestDto,
  BookingSlotsDto,
  BookingSlotsQuery,
} from './booking-availability.dto'
import { BookingAvailabilityService } from './booking-availability.service'

/** The errors every picker read may answer: 400, 401 (an invalid token), 404 (an unknown activity), 503 (suspended). */
const ReadErrors = () =>
  applyDecorators(
    ApiBadRequestResponse({ type: ErrorDto }),
    ApiUnauthorizedResponse({ type: ErrorDto }),
    ApiNotFoundResponse({ type: ErrorDto }),
    ApiServiceUnavailableResponse({ type: ErrorDto }),
  )

/**
 * Customer-booking design §4: the picker's public reads and its price check (BKG-1, BKG-5, BKG-14, BKG-15, BKG-17). ADR draft C: a guest gets the
 * default prices and `me: null`; a valid token prices with the caller's groups; an invalid one is a 401.
 */
@Access.optionalSignIn()
@ApiTags(BOOKING_AVAILABILITY_TAG)
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller(BOOKING_PATH)
export class BookingAvailabilityController {
  constructor(private readonly availabilityService: BookingAvailabilityService) {}

  @Get(ACTIVITIES_PATH)
  @ApiOkResponse({ type: [BookingActivityDto] })
  @ReadErrors()
  getActivities(): Promise<BookingActivityDto[]> {
    return this.availabilityService.getActivities()
  }

  @Get(DAYS_PATH)
  @ApiOkResponse({ type: BookingDaysDto })
  @ReadErrors()
  getDays(@Query() query: BookingDaysQuery): Promise<BookingDaysDto> {
    return this.availabilityService.getDays(query)
  }

  @Get(DAY_PATH)
  @ApiOkResponse({ type: BookingDayDto })
  @ReadErrors()
  getDay(@Query() query: BookingDayQuery): Promise<BookingDayDto> {
    return this.availabilityService.getDay(query)
  }

  @Get(SLOTS_PATH)
  @ApiOkResponse({ type: BookingSlotsDto })
  @ReadErrors()
  getSlots(@Query() query: BookingSlotsQuery): Promise<BookingSlotsDto> {
    return this.availabilityService.getSlots(query)
  }

  /** A time without a price is an answer; 409 CATALOGUE_ITEM_ARCHIVED as the pricing quote answers it; 409 or 429 for a code. */
  @CodeRoute()
  @Post(PRICE_PATH)
  @pricedOrUnpriced(BookingPriceAnswerDto)
  @ApiConflictResponse({ type: ErrorDto })
  @ReadErrors()
  @HttpCode(200)
  getPrice(@Body() body: BookingPriceRequestDto, @Ip() ip: string): Promise<BookingPriceAnswerDto | UnpricedQuoteDto> {
    return this.availabilityService.getPrice(body, ip)
  }
}
