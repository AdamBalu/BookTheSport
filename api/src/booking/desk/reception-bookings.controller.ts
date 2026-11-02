import {
  applyDecorators,
  Body,
  Controller,
  Delete,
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
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import {
  BOOKING_PARAM,
  BOOKINGS_PATH,
  CANCEL_PATH,
  MOVE_PATH,
  MOVE_PREVIEW_PATH,
  NO_SHOW_PATH,
  PASS_OPTIONS_PATH,
  PASS_PATH,
  RECEPTION_BOOKINGS_TAG,
  RECEPTION_PATH,
  SUMMARIES_PATH,
  SUMMARY_PATH,
} from '../config'
import { NoShowBookingDto, StaffCancelDto } from './booking-fees.dto'
import { BookingFeesService } from './booking-fees.service'
import { BookingHoverDto, BookingSummariesDto } from './booking-hover.dto'
import { BookingHoverService } from './booking-hover.service'
import { MoveBookingDto, MovePreviewDto, MoveTargetDto } from './booking-move.dto'
import { BookingMoveService } from './booking-move.service'
import { ApplyPassReqDto, PassOfferDto } from './booking-pass.dto'
import { BookingPassService } from './booking-pass.service'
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
 * personal-data view, and the panel's move, no-show and cancel actions. Reception and up; no support route. Registered after `DeskBookingsController`, so its literal `pay-later`
 * segment never reaches `ParseUUIDPipe`. Every answer is `no-store`: it carries the booker's name and phone.
 */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(RECEPTION_BOOKINGS_TAG)
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller(`${RECEPTION_PATH}/${BOOKINGS_PATH}`)
@UseInterceptors(NoStoreInterceptor)
export class ReceptionBookingsController {
  constructor(
    private readonly bookings: ReceptionBookingsService,
    private readonly hover: BookingHoverService,
    private readonly fees: BookingFeesService,
    private readonly moves: BookingMoveService,
    private readonly passes: BookingPassService,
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

  // Read-only and not a logged view: the blocks on screen, cached by the web until a card shows one and reads it (§2.8).
  @Post(SUMMARIES_PATH)
  @ApiOkResponse({ type: [BookingHoverDto] })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  @HttpCode(200)
  summaries(@Body() dto: BookingSummariesDto): Promise<BookingHoverDto[]> {
    return this.hover.summaries(dto.ids)
  }

  // Read-only: the re-priced target and the difference "Přesunout" confirms (BKG-8); the move's errors, nothing written.
  @Post(`${BOOKING_ID_PATH}/${MOVE_PREVIEW_PATH}`)
  @ApiOkResponse({ type: MovePreviewDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  @HttpCode(200)
  movePreview(
    @Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string,
    @Body() body: MoveTargetDto,
  ): Promise<MovePreviewDto> {
    return this.moves.preview(bookingId, body)
  }

  @Post(`${BOOKING_ID_PATH}/${MOVE_PATH}`)
  @DeskActionResponses()
  @HttpCode(200)
  move(
    @Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string,
    @Body() body: MoveBookingDto,
  ): Promise<ReceptionBookingDto> {
    return this.moves.move(bookingId, body)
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

  @Needs.all(CentreModuleEnum.RESERVATIONS, CentreModuleEnum.PASSES)
  @Get(`${BOOKING_ID_PATH}/${PASS_OPTIONS_PATH}`)
  @ApiOkResponse({ type: [PassOfferDto] })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  passOptions(@Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string): Promise<PassOfferDto[]> {
    return this.passes.options(bookingId)
  }

  @Needs.all(CentreModuleEnum.RESERVATIONS, CentreModuleEnum.PASSES)
  @Post(`${BOOKING_ID_PATH}/${PASS_PATH}`)
  @DeskActionResponses()
  @HttpCode(200)
  applyPass(
    @Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string,
    @Body() body: ApplyPassReqDto,
  ): Promise<ReceptionBookingDto> {
    return this.passes.apply(bookingId, body)
  }

  @Needs.all(CentreModuleEnum.RESERVATIONS, CentreModuleEnum.PASSES)
  @Delete(`${BOOKING_ID_PATH}/${PASS_PATH}`)
  @DeskActionResponses()
  @HttpCode(200)
  returnPass(@Param(BOOKING_PARAM, ParseUUIDPipe) bookingId: string): Promise<ReceptionBookingDto> {
    return this.passes.remove(bookingId)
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
