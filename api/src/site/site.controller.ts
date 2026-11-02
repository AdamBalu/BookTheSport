import { Controller, Get } from '@nestjs/common'
import { ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../auth/authorization/staff-role.enum'
import { Needs } from '../tenancy/needs.decorator'
import { SITE_TAG } from './config'
import { SiteAdminDto } from './site.dto'
import { SiteService } from './site.service'

/** ADM-3: the centre admin's read of the look, the public details and the photos (design §7). */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(SITE_TAG)
@Needs.core()
@Controller(SITE_TAG)
export class SiteController {
  constructor(private readonly siteService: SiteService) {}

  @Get()
  @ApiOkResponse({ type: SiteAdminDto })
  get(): Promise<SiteAdminDto> {
    return this.siteService.get()
  }
}
