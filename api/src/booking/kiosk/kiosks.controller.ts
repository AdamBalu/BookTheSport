import { Body, Controller, Delete, HttpCode, Param, ParseUUIDPipe, Post, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { CHECK_IN_TAG, KIOSK_PARAM, KIOSKS_PATH, RECEPTION_PATH } from '../config'
import { PairedKioskDto, PairKioskDto } from './kiosk.dto'
import { KiosksService } from './kiosks.service'

/** Check-in design §2.7, §4.1: reception pairs the tablet it stands at, the centre admin revokes one. */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CHECK_IN_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.all(CentreModuleEnum.RESERVATIONS, CentreModuleEnum.CHECK_IN)
@Controller(RECEPTION_PATH)
export class KiosksController {
  constructor(private readonly kiosksService: KiosksService) {}

  @Post(KIOSKS_PATH)
  @ApiBody({ type: PairKioskDto, required: false })
  @ApiCreatedResponse({ type: PairedKioskDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the parameter exists only for the ValidationPipe's 400
  create(@Body() _body: PairKioskDto): Promise<PairedKioskDto> {
    return this.kiosksService.create()
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Delete(`${KIOSKS_PATH}/:${KIOSK_PARAM}`)
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @HttpCode(204)
  revoke(@Param(KIOSK_PARAM, ParseUUIDPipe) kioskId: string): Promise<void> {
    return this.kiosksService.revoke(kioskId)
  }
}
