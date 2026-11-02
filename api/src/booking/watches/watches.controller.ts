import { Body, Controller, Delete, HttpCode, Param, ParseUUIDPipe, Put } from '@nestjs/common'
import { ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { WatchDto } from '../availability/booking-availability.dto'
import { BookingErrorResponses } from '../booking-error-responses'
import { BOOKING_PATH, BOOKING_WATCHES_TAG, WATCH_PARAM, WATCHES_PATH } from '../config'
import { SaveWatchDto } from './watches.dto'
import { WatchesService } from './watches.service'

/** Design §2.8, §5.4: a customer watches a sold-out day or part of it (BKG-16). */
@Access.signedIn()
@ApiTags(BOOKING_WATCHES_TAG)
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller(`${BOOKING_PATH}/${WATCHES_PATH}`)
export class WatchesController {
  constructor(private readonly watchesService: WatchesService) {}

  @Put()
  @ApiOkResponse({ type: WatchDto })
  @BookingErrorResponses()
  @HttpCode(200)
  save(@Body() body: SaveWatchDto): Promise<WatchDto> {
    return this.watchesService.save(body)
  }

  @Delete(`:${WATCH_PARAM}`)
  @ApiNoContentResponse()
  @BookingErrorResponses()
  @HttpCode(204)
  delete(@Param(WATCH_PARAM, ParseUUIDPipe) watchId: string): Promise<void> {
    return this.watchesService.delete(watchId)
  }
}
