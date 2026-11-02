import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { NoBodyLog } from '../../logging/no-body-log.decorator'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { ARRIVE_PATH, ENTRIES_TAG, ENTRY_PARAM, RECEPTION_ENTRIES_PATH, UNDO_ENTRY_PATH } from '../config'
import { EntryArriveDto, EntryTakeDto, EntryViewDto, TodayEntriesDto } from './entries.dto'
import { EntriesService } from './entries.service'

/** CHK-5: entry with no booking at the desk (centre modules design §6, §10). Not at a tablet (decision 11). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(ENTRIES_TAG)
@Needs.all(CentreModuleEnum.CHECK_IN, CentreModuleEnum.PASSES)
@Controller(RECEPTION_ENTRIES_PATH)
@UseInterceptors(NoStoreInterceptor)
export class EntriesController {
  constructor(private readonly entries: EntriesService) {}

  @Post(ARRIVE_PATH)
  @NoBodyLog()
  @ApiOkResponse({ type: EntryViewDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  arrive(@Body() body: EntryArriveDto): Promise<EntryViewDto> {
    return this.entries.arrive(body)
  }

  @Post()
  @ApiOkResponse({ type: EntryViewDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  take(@Body() body: EntryTakeDto): Promise<EntryViewDto> {
    return this.entries.take(body)
  }

  @Post(`:${ENTRY_PARAM}/${UNDO_ENTRY_PATH}`)
  @ApiOkResponse({ type: EntryViewDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  undo(@Param(ENTRY_PARAM, ParseUUIDPipe) entryId: string): Promise<EntryViewDto> {
    return this.entries.undo(entryId)
  }

  @Get()
  @ApiOkResponse({ type: TodayEntriesDto })
  getToday(): Promise<TodayEntriesDto> {
    return this.entries.getToday()
  }
}
