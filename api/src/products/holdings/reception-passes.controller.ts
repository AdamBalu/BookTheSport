import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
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
import { ADJUST_PATH, DRAW_PATH, HOLDINGS_TAG, PASS_PARAM, RECEPTION_PASSES_PATH } from '../config'
import { AdjustPassReqDto, DrawPassReqDto, HoldingPassDto } from './holdings.dto'
import { PassDeskService } from './pass-desk.service'

const PASS_ID_PATH = `:${PASS_PARAM}`

/** PAS-2: a visit to a service that is not booked, and the centre admin's correction (passes design §7). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(HOLDINGS_TAG)
@Needs.all(CentreModuleEnum.PASSES)
@Controller(RECEPTION_PASSES_PATH)
@UseInterceptors(NoStoreInterceptor)
export class ReceptionPassesController {
  constructor(private readonly passDesk: PassDeskService) {}

  @Post(`${PASS_ID_PATH}/${DRAW_PATH}`)
  @ApiOkResponse({ type: HoldingPassDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  draw(@Param(PASS_PARAM, ParseUUIDPipe) passId: string, @Body() body: DrawPassReqDto): Promise<HoldingPassDto> {
    return this.passDesk.draw(passId, body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(`${PASS_ID_PATH}/${ADJUST_PATH}`)
  @ApiOkResponse({ type: HoldingPassDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  adjust(@Param(PASS_PARAM, ParseUUIDPipe) passId: string, @Body() body: AdjustPassReqDto): Promise<HoldingPassDto> {
    return this.passDesk.adjust(passId, body)
  }
}
