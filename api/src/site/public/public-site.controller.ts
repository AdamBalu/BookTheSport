import { Controller, Get, Header } from '@nestjs/common'
import { ApiNotFoundResponse, ApiOkResponse, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger'

import { Public } from '../../auth/authentication/public.decorator'
import { ErrorDto } from '../../common/dto/error.dto'
import { Needs } from '../../tenancy/needs.decorator'
import { PUBLIC_PATH, SITE_TAG } from '../config'
import { PublicSiteDto } from './public-site.dto'
import { PublicSiteService } from './public-site.service'

/** The answer depends on the address it was requested on; shared caches must not serve it across centres. */
const PUBLIC_SITE_VARY = 'Host, X-Forwarded-Host'
/** Revalidated on every visit: an edit shows on the next load. */
const PUBLIC_SITE_CACHE_CONTROL = 'private, no-cache'

/** Public: guests see the centre's home and text pages (TEN-6); no personal data. Centre required (404). */
@Public()
@ApiTags(SITE_TAG)
@Needs.core()
@Controller(SITE_TAG)
export class PublicSiteController {
  constructor(private readonly publicSiteService: PublicSiteService) {}

  @Get(PUBLIC_PATH)
  @Header('Vary', PUBLIC_SITE_VARY)
  @Header('Cache-Control', PUBLIC_SITE_CACHE_CONTROL)
  @ApiOkResponse({ type: PublicSiteDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiTooManyRequestsResponse({ type: ErrorDto })
  get(): Promise<PublicSiteDto> {
    return this.publicSiteService.get()
  }
}
