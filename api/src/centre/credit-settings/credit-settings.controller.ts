import { Body, Controller, Get, HttpCode, Patch, UseInterceptors } from '@nestjs/common'
import { ApiBadRequestResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { CREDIT_SETTINGS_PATH, CREDIT_SETTINGS_TAG } from './config'
import { CreditSettingsDto, PatchCreditSettingsDto } from './credit-settings.dto'
import { CreditSettingsService } from './credit-settings.service'

/** Credit design §4: the centre admin's rules for credit, saved per field. */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(CREDIT_SETTINGS_TAG)
@UseInterceptors(NoStoreInterceptor)
@Needs.all(CentreModuleEnum.CREDIT)
@Controller(CREDIT_SETTINGS_PATH)
export class CreditSettingsController {
  constructor(private readonly creditSettingsService: CreditSettingsService) {}

  @Get()
  @ApiOkResponse({ type: CreditSettingsDto })
  get(): Promise<CreditSettingsDto> {
    return this.creditSettingsService.get()
  }

  @Patch()
  @ApiOkResponse({ type: CreditSettingsDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @HttpCode(200)
  patch(@Body() body: PatchCreditSettingsDto): Promise<CreditSettingsDto> {
    return this.creditSettingsService.patch(body)
  }
}
