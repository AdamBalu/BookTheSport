import { Body, Controller, HttpCode, Ip, Post } from '@nestjs/common'
import { ApiBadRequestResponse, ApiOkResponse, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoBodyLog } from '../../logging/no-body-log.decorator'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { CHECK_PATH, CODES_PATH, RECEPTION_PATH } from '../config'
import { CodeCheckDto, CodeCheckReqDto, DeskCodeCheckReqDto } from './codes.dto'
import { CodesService } from './codes.service'

/** VOU-3: the shared field's check (passes design §2.6, §7). Manual transaction: a failure commits on its own. */
@ApiTags(CODES_PATH)
@Needs.all(CentreModuleEnum.VOUCHERS)
@Controller()
export class CodesController {
  constructor(private readonly codesService: CodesService) {}

  @Access.signedIn()
  @ManualTenantTransaction()
  @NoBodyLog()
  @Post(`${CODES_PATH}/${CHECK_PATH}`)
  @ApiOkResponse({ type: CodeCheckDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiTooManyRequestsResponse({ type: ErrorDto })
  @HttpCode(200)
  check(@Body() body: CodeCheckReqDto, @Ip() ip: string): Promise<CodeCheckDto> {
    return this.codesService.check(body, ip)
  }

  @Access.staff(StaffRoleEnum.RECEPTION)
  @ManualTenantTransaction()
  @NoBodyLog()
  @Post(`${RECEPTION_PATH}/${CODES_PATH}/${CHECK_PATH}`)
  @ApiOkResponse({ type: CodeCheckDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiTooManyRequestsResponse({ type: ErrorDto })
  @HttpCode(200)
  checkAtDesk(@Body() body: DeskCodeCheckReqDto, @Ip() ip: string): Promise<CodeCheckDto> {
    return this.codesService.checkAtDesk(body, ip)
  }
}
