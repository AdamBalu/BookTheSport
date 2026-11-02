import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common'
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
import { CentreScope } from '../../tenancy/centre-scope.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { PLATFORM_TAG } from '../config'
import { RESTORE_PARAM, RESTORES_PATH } from './config'
import { RestoreService } from './restore.service'
import { CentreRestoreDto, CreateRestoreDto } from './snapshots.dto'

/** PLT-3 / XC-6: a platform admin restores a snapshot into a suspended or absent centre. */
@CentreScope('none')
@Access.platformAdmin()
@ApiTags(PLATFORM_TAG)
@Needs.core()
@Controller(PLATFORM_TAG)
export class RestoresController {
  constructor(private readonly restoreService: RestoreService) {}

  /** 202: the restore runs in the background; poll `GET restores/:restoreId` until `completed` or `failed`. */
  @Post(RESTORES_PATH)
  @ApiAcceptedResponse({ type: CentreRestoreDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(202)
  create(@Body() body: CreateRestoreDto): Promise<CentreRestoreDto> {
    return this.restoreService.create(body.snapshotId)
  }

  @Get(`${RESTORES_PATH}/:${RESTORE_PARAM}`)
  @ApiOkResponse({ type: CentreRestoreDto })
  @ApiForbiddenResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  get(@Param(RESTORE_PARAM, ParseUUIDPipe) restoreId: string): Promise<CentreRestoreDto> {
    return this.restoreService.get(restoreId)
  }
}
