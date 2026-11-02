import { Controller, Get, Query } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { AVAILABILITY_PATH, CATALOGUE_TAG } from '../config'
import { AvailabilityDto, AvailabilityQueryDto } from './availability.dto'
import { AvailabilityService } from './availability.service'

/** Design §7: open and bookable resource time for staff (RES-2, RES-3, RES-4, RES-7); reception reads it. */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CATALOGUE_TAG)
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller(CATALOGUE_TAG)
export class AvailabilityController {
  constructor(private readonly availabilityService: AvailabilityService) {}

  @Get(AVAILABILITY_PATH)
  @ApiOkResponse({ type: AvailabilityDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  get(@Query() query: AvailabilityQueryDto): Promise<AvailabilityDto> {
    return this.availabilityService.get(query)
  }
}
