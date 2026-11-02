import { Controller, Get, Header } from '@nestjs/common'
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger'

import { Public } from '../../auth/authentication/public.decorator'
import { ErrorDto } from '../../common/dto/error.dto'
import { Needs } from '../../tenancy/needs.decorator'
import { OPENING_HOURS_TAG, PUBLIC_PATH } from '../config'
import { PublicOpeningHoursDto } from './public-opening-hours.dto'
import { PublicOpeningHoursService } from './public-opening-hours.service'

/** The answer depends on the address it was requested on; shared caches must not serve it across centres. */
const PUBLIC_HOURS_VARY = 'Host, X-Forwarded-Host'
/** Revalidated on every visit, as `/site/public`: a changed exception shows on the next load. */
const PUBLIC_HOURS_CACHE_CONTROL = 'private, no-cache'

/** Public: the home's opening-hours card for guests (design §4, §10.1); centre-level hours only. Centre required. */
@Public()
@ApiTags(OPENING_HOURS_TAG)
@Needs.core()
@Controller(OPENING_HOURS_TAG)
export class PublicOpeningHoursController {
  constructor(private readonly publicOpeningHoursService: PublicOpeningHoursService) {}

  @Get(PUBLIC_PATH)
  @Header('Vary', PUBLIC_HOURS_VARY)
  @Header('Cache-Control', PUBLIC_HOURS_CACHE_CONTROL)
  @ApiOkResponse({ type: PublicOpeningHoursDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiServiceUnavailableResponse({ type: ErrorDto })
  @ApiTooManyRequestsResponse({ type: ErrorDto })
  get(): Promise<PublicOpeningHoursDto> {
    return this.publicOpeningHoursService.get()
  }
}
