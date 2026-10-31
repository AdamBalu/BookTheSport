import { Controller, Get, Header, Param, ParseUUIDPipe, StreamableFile, UseInterceptors } from '@nestjs/common'
import { ApiConflictResponse, ApiNotFoundResponse, ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger'

import { AuthenticatedUser } from '../../auth/authentication/jwt.types'
import { User } from '../../auth/authentication/user.decorator'
import { Access } from '../../auth/authorization/access.decorator'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { HOLDINGS_PATH, HOLDINGS_TAG, ME_PATH, SHOP_PATH, VOUCHER_PARAM, VOUCHER_PDF_PATH } from '../config'
import { VoucherFilesService } from '../vouchers/voucher-files.service'
import { HoldingsDto, ShopProductDto } from './holdings.dto'
import { HoldingsService } from './holdings.service'

/** PAS-3, MEM-1, VOU-1: what the signed-in customer holds and can buy (passes design §7). Always their own (XC-3). */
@Access.signedIn()
@ApiTags(HOLDINGS_TAG)
@Controller(ME_PATH)
@UseInterceptors(NoStoreInterceptor)
export class MyHoldingsController {
  constructor(
    private readonly holdingsService: HoldingsService,
    private readonly voucherFiles: VoucherFilesService,
  ) {}

  @Get(SHOP_PATH)
  @ApiOkResponse({ type: [ShopProductDto] })
  @ApiConflictResponse({ type: ErrorDto })
  getShop(): Promise<ShopProductDto[]> {
    return this.holdingsService.getShop()
  }

  @Get(HOLDINGS_PATH)
  @ApiOkResponse({ type: HoldingsDto })
  @ApiConflictResponse({ type: ErrorDto })
  getMine(): Promise<HoldingsDto> {
    return this.holdingsService.getMine()
  }

  @ManualTenantTransaction()
  @Get(VOUCHER_PDF_PATH)
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  getVoucherPdf(
    @User() user: AuthenticatedUser,
    @Param(VOUCHER_PARAM, ParseUUIDPipe) voucherId: string,
  ): Promise<StreamableFile> {
    return this.voucherFiles.downloadOwn(user, voucherId)
  }
}
