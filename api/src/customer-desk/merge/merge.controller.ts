import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseInterceptors } from '@nestjs/common'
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
import { CUSTOMERS_TAG } from '../../customer/config'
import { Needs } from '../../tenancy/needs.decorator'
import { CUSTOMER_DESK_TAG, CUSTOMER_PARAM, MERGE_PATH, MERGE_PREVIEW_PATH } from '../config'
import { MergePreviewDto, MergePreviewQuery, MergeReqDto, MergeResultDto } from './merge.dto'
import { ProfileMergeService } from './profile-merge.service'

/**
 * CUS-4 (customers design §4.1): the merge preview and the merge of a duplicate into the customer in the path (the
 * survivor). Reception may merge (architect's call 13). Ids only in the URL.
 */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CUSTOMER_DESK_TAG)
@Needs.core()
@Controller(CUSTOMERS_TAG)
@UseInterceptors(NoStoreInterceptor)
export class MergeController {
  constructor(private readonly merges: ProfileMergeService) {}

  @Get(MERGE_PREVIEW_PATH)
  @ApiOkResponse({ type: MergePreviewDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  preview(
    @Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string,
    @Query() query: MergePreviewQuery,
  ): Promise<MergePreviewDto> {
    return this.merges.preview(customerId, query.duplicateId)
  }

  @Post(MERGE_PATH)
  @ApiOkResponse({ type: MergeResultDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  merge(@Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string, @Body() body: MergeReqDto): Promise<MergeResultDto> {
    return this.merges.merge(customerId, body.duplicateId)
  }
}
