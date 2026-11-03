import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseInterceptors } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import {
  MEMBERSHIP_VOID_PATH,
  PASS_VOID_PATH,
  PAYMENTS_TAG,
  RECEPTION_PATH,
  VOID_IMPORTED_PATH,
  VOID_PREVIEW_PATH,
  VOUCHER_VOID_PATH,
} from '../config'
import { RefundDto } from '../refunds/refunds.dto'
import {
  VoidHoldingDto,
  VoidImportedDto,
  VoidMembershipDto,
  VoidPreviewDto,
  VoidPreviewQuery,
} from './void-holding.dto'
import { VoidHoldingService } from './void-holding.service'

/** "Vrátit a zrušit" on the customer card (passes design §7, §8.4): reception plus the Refund permission (`assertMayRefund`). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(PAYMENTS_TAG)
@UseInterceptors(NoStoreInterceptor)
@ApiBadRequestResponse({ type: ErrorDto })
@ApiForbiddenResponse({ type: ErrorDto })
@ApiNotFoundResponse({ type: ErrorDto })
@ApiConflictResponse({ type: ErrorDto })
@Needs.all(CentreModuleEnum.PASSES)
@Controller(RECEPTION_PATH)
export class VoidHoldingController {
  constructor(private readonly voids: VoidHoldingService) {}

  @Post(PASS_VOID_PATH)
  @ApiOkResponse({ type: [RefundDto] })
  @HttpCode(200)
  voidPass(@Param('passId', ParseUUIDPipe) id: string, @Body() body: VoidHoldingDto): Promise<RefundDto[]> {
    return this.voids.voidPass(id, body)
  }

  @Needs.all(CentreModuleEnum.VOUCHERS)
  @Post(VOUCHER_VOID_PATH)
  @ApiOkResponse({ type: [RefundDto] })
  @HttpCode(200)
  voidVoucher(@Param('voucherId', ParseUUIDPipe) id: string, @Body() body: VoidHoldingDto): Promise<RefundDto[]> {
    return this.voids.voidVoucher(id, body)
  }

  @Post(MEMBERSHIP_VOID_PATH)
  @ApiOkResponse({ type: [RefundDto] })
  @HttpCode(200)
  voidMembership(
    @Param('membershipId', ParseUUIDPipe) id: string,
    @Body() body: VoidMembershipDto,
  ): Promise<RefundDto[]> {
    return this.voids.voidMembership(id, body)
  }

  @Post(`${PASS_VOID_PATH}/${VOID_IMPORTED_PATH}`)
  @ApiNoContentResponse()
  @HttpCode(204)
  voidImportedPass(@Param('passId', ParseUUIDPipe) id: string, @Body() body: VoidImportedDto): Promise<void> {
    return this.voids.voidImported({ kind: 'pass', id }, body)
  }

  @Needs.all(CentreModuleEnum.VOUCHERS)
  @Post(`${VOUCHER_VOID_PATH}/${VOID_IMPORTED_PATH}`)
  @ApiNoContentResponse()
  @HttpCode(204)
  voidImportedVoucher(@Param('voucherId', ParseUUIDPipe) id: string, @Body() body: VoidImportedDto): Promise<void> {
    return this.voids.voidImported({ kind: 'voucher', id }, body)
  }

  @Post(`${MEMBERSHIP_VOID_PATH}/${VOID_IMPORTED_PATH}`)
  @ApiNoContentResponse()
  @HttpCode(204)
  voidImportedMembership(
    @Param('membershipId', ParseUUIDPipe) id: string,
    @Body() body: VoidImportedDto,
  ): Promise<void> {
    return this.voids.voidImported({ kind: 'membership', id }, body)
  }

  @Get(`${PASS_VOID_PATH}/${VOID_PREVIEW_PATH}`)
  @ApiOkResponse({ type: VoidPreviewDto })
  previewPass(@Param('passId', ParseUUIDPipe) id: string): Promise<VoidPreviewDto> {
    return this.voids.preview({ kind: 'pass', id }, undefined)
  }

  @Needs.all(CentreModuleEnum.VOUCHERS)
  @Get(`${VOUCHER_VOID_PATH}/${VOID_PREVIEW_PATH}`)
  @ApiOkResponse({ type: VoidPreviewDto })
  previewVoucher(@Param('voucherId', ParseUUIDPipe) id: string): Promise<VoidPreviewDto> {
    return this.voids.preview({ kind: 'voucher', id }, undefined)
  }

  @Get(`${MEMBERSHIP_VOID_PATH}/${VOID_PREVIEW_PATH}`)
  @ApiOkResponse({ type: VoidPreviewDto })
  previewMembership(
    @Param('membershipId', ParseUUIDPipe) id: string,
    @Query() query: VoidPreviewQuery,
  ): Promise<VoidPreviewDto> {
    return this.voids.preview({ kind: 'membership', id }, query.amountMinor)
  }
}
