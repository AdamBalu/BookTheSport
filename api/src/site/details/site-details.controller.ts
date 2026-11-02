import { Body, Controller, HttpCode, Put } from '@nestjs/common'
import { ApiBadRequestResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { DETAILS_PATH, SITE_TAG } from '../config'
import { SiteDetailsDto, UpdateSiteDetailsDto } from './site-details.dto'
import { SiteDetailsService } from './site-details.service'

/** ADM-3 / TEN-6: the centre admin edits the centre's public details (design §5). */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(SITE_TAG)
@Needs.core()
@Controller(SITE_TAG)
export class SiteDetailsController {
  constructor(private readonly siteDetailsService: SiteDetailsService) {}

  /** No request transaction: the map tiles are fetched between the database steps (ADR-0021 draft). */
  @ManualTenantTransaction()
  @Put(DETAILS_PATH)
  @ApiOkResponse({ type: SiteDetailsDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @HttpCode(200)
  update(@Body() body: UpdateSiteDetailsDto): Promise<SiteDetailsDto> {
    return this.siteDetailsService.update(body)
  }
}
