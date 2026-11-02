import { Controller, Get, Header, Param, ParseUUIDPipe, Query, StreamableFile, UseInterceptors } from '@nestjs/common'
import { ApiConflictResponse, ApiNotFoundResponse, ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger'

import { AuthenticatedUser } from '../../auth/authentication/jwt.types'
import { User } from '../../auth/authentication/user.decorator'
import { Access } from '../../auth/authorization/access.decorator'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import {
  HOLDINGS_PATH,
  HOLDINGS_TAG,
  ME_PATH,
  PRODUCT_DATES_PATH,
  PRODUCT_PARAM,
  VOUCHER_PARAM,
  VOUCHER_PDF_PATH,
} from '../config'
import { VoucherFilesService } from '../vouchers/voucher-files.service'
import { HoldingsDto, ProductDatesDto, ProductDatesQuery } from './holdings.dto'
import { HoldingsService } from './holdings.service'

/** PAS-3, MEM-1, VOU-1: what the signed-in customer holds (passes design §7). Always their own (XC-3). */
@Access.signedIn()
@ApiTags(HOLDINGS_TAG)
@Needs.any(CentreModuleEnum.PASSES, CentreModuleEnum.VOUCHERS)
@Controller(ME_PATH)
@UseInterceptors(NoStoreInterceptor)
export class MyHoldingsController {
  constructor(
    private readonly holdingsService: HoldingsService,
    private readonly voucherFiles: VoucherFilesService,
  ) {}

  @Get(HOLDINGS_PATH)
  @ApiOkResponse({ type: HoldingsDto })
  @ApiConflictResponse({ type: ErrorDto })
  getMine(): Promise<HoldingsDto> {
    return this.holdingsService.getMine()
  }

  @Get(PRODUCT_DATES_PATH)
  @ApiOkResponse({ type: ProductDatesDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  getMyDates(
    @Param(PRODUCT_PARAM, ParseUUIDPipe) productId: string,
    @Query() query: ProductDatesQuery,
  ): Promise<ProductDatesDto> {
    return this.holdingsService.getMyDates(productId, query.validFrom)
  }

  @ManualTenantTransaction()
  @Needs.all(CentreModuleEnum.VOUCHERS)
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
