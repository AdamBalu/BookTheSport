import { Body, Controller, Get, HttpCode, Put, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { BOOKING_PATH, BOOKING_RULES_TAG, RULES_PATH } from '../config'
import { BookingRulesDto, SaveBookingRulesDto } from './booking-rules.dto'
import { BookingRulesService } from './booking-rules.service'

/** Customer-booking design §4: reception reads the booking rules (the desk explains them), the centre admin saves them. */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(BOOKING_RULES_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller(BOOKING_PATH)
export class BookingRulesController {
  constructor(private readonly bookingRulesService: BookingRulesService) {}

  @Get(RULES_PATH)
  @ApiOkResponse({ type: BookingRulesDto })
  get(): Promise<BookingRulesDto> {
    return this.bookingRulesService.get()
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Put(RULES_PATH)
  @ApiOkResponse({ type: BookingRulesDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  save(@Body() body: SaveBookingRulesDto): Promise<BookingRulesDto> {
    return this.bookingRulesService.save(body)
  }
}
