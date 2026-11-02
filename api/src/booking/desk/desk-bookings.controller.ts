import { Body, Controller, Get, HttpCode, Post, Query, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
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
import { BOOKINGS_PATH, PAY_LATER_PATH, RECEPTION_BOOKINGS_TAG, RECEPTION_PATH } from '../config'
import { CreateDeskBookingDto, DeskPayLaterDto, DeskPayLaterQuery } from './desk-bookings.dto'
import { DeskBookingsService } from './desk-bookings.service'
import { ReceptionBookingDto } from './reception-booking.dto'

/**
 * Reception-calendar design §4.1 (CAL-3, BKG-5, BKG-8, AUTH-5): reception books a court at the desk for a found
 * customer or a walk-in, and asks whether pay later is offered. Reception and up; no support route. Every answer is
 * `no-store`: it carries the booker's name and phone.
 */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(RECEPTION_BOOKINGS_TAG)
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller(`${RECEPTION_PATH}/${BOOKINGS_PATH}`)
@UseInterceptors(NoStoreInterceptor)
export class DeskBookingsController {
  constructor(private readonly deskBookings: DeskBookingsService) {}

  // Declared before the `:bookingId` routes of the panel (T4), so the literal segment never reaches ParseUUIDPipe.
  @Get(PAY_LATER_PATH)
  @ApiOkResponse({ type: DeskPayLaterDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  payLater(@Query() query: DeskPayLaterQuery): Promise<DeskPayLaterDto> {
    return this.deskBookings.payLater(query)
  }

  @Post()
  @ApiCreatedResponse({ type: ReceptionBookingDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@Body() body: CreateDeskBookingDto): Promise<ReceptionBookingDto> {
    return this.deskBookings.create(body)
  }
}
