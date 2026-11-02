import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common'
import {
  ApiAcceptedResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { ErrorDto } from '../../common/dto/error.dto'
import { GetPaginatedDto, Paginator } from '../../common/dto/paginator.dto'
import { CentreScope } from '../../tenancy/centre-scope.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { createPaginatedDto } from '../../utils/paginator.utils'
import { PLATFORM_TAG } from '../config'
import { CENTRE_PARAM, SNAPSHOTS_PATH } from './config'
import { SnapshotService } from './snapshot.service'
import { CentreSnapshotDto, CentreSnapshotQueryDto } from './snapshots.dto'

/** PLT-3 / XC-6: a platform admin exports one centre; the archive is never downloadable (XC-20). */
@CentreScope('none')
@Access.platformAdmin()
@ApiTags(PLATFORM_TAG)
@Needs.core()
@Controller(PLATFORM_TAG)
export class SnapshotsController {
  constructor(private readonly snapshotService: SnapshotService) {}

  /** 202: the export runs in the background; poll the list until the row is `ready` or `failed`. */
  @Post(SNAPSHOTS_PATH)
  @ApiAcceptedResponse({ type: CentreSnapshotDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(202)
  create(@Param(CENTRE_PARAM, ParseUUIDPipe) centreId: string): Promise<CentreSnapshotDto> {
    return this.snapshotService.create(centreId)
  }

  @Get(SNAPSHOTS_PATH)
  @ApiOkResponse({ type: GetPaginatedDto(CentreSnapshotDto) })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  async getAll(
    @Param(CENTRE_PARAM, ParseUUIDPipe) centreId: string,
    @Query() query: CentreSnapshotQueryDto,
  ): Promise<Paginator<CentreSnapshotDto>> {
    const { data, total } = await this.snapshotService.getAll(centreId, query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }
}
