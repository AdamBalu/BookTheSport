import { Controller, Get, Header, Param, ParseUUIDPipe, Query, StreamableFile, UseInterceptors } from '@nestjs/common'
import { ApiConflictResponse, ApiNotFoundResponse, ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { GetPaginatedDto, Paginator } from '../../common/dto/paginator.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { createPaginatedDto } from '../../utils/paginator.utils'
import {
  CUSTOMER_PARAM,
  HOLDINGS_TAG,
  IMPORTED_VOUCHERS_PATH,
  PRODUCT_DATES_PATH,
  PRODUCT_PARAM,
  RECEPTION_CUSTOMER_HOLDINGS_PATH,
  RECEPTION_PATH,
  SHOP_PATH,
  VOUCHER_PARAM,
  VOUCHER_PDF_PATH,
} from '../config'
import { VoucherFilesService } from '../vouchers/voucher-files.service'
import {
  DeskProductDatesQuery,
  HoldingsDto,
  ImportedVoucherDto,
  ImportedVouchersQuery,
  ProductDatesDto,
  ShopProductDto,
} from './holdings.dto'
import { HoldingsService } from './holdings.service'

/** PAS-3: what the desk sells, and what a customer holds on their card (passes design §7). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(HOLDINGS_TAG)
@Needs.any(CentreModuleEnum.PASSES, CentreModuleEnum.VOUCHERS)
@Controller(RECEPTION_PATH)
@UseInterceptors(NoStoreInterceptor)
export class ReceptionHoldingsController {
  constructor(
    private readonly holdingsService: HoldingsService,
    private readonly voucherFiles: VoucherFilesService,
  ) {}

  @Get(SHOP_PATH)
  @ApiOkResponse({ type: [ShopProductDto] })
  getShop(): Promise<ShopProductDto[]> {
    return this.holdingsService.getDeskShop()
  }

  @Get(PRODUCT_DATES_PATH)
  @ApiOkResponse({ type: ProductDatesDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  getDeskDates(
    @Param(PRODUCT_PARAM, ParseUUIDPipe) productId: string,
    @Query() query: DeskProductDatesQuery,
  ): Promise<ProductDatesDto> {
    return this.holdingsService.getDeskDates(productId, query.customerId, query.validFrom)
  }

  @Get(RECEPTION_CUSTOMER_HOLDINGS_PATH)
  @ApiOkResponse({ type: HoldingsDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  getOfCustomer(@Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string): Promise<HoldingsDto> {
    return this.holdingsService.getOfCustomer(customerId)
  }

  @Needs.all(CentreModuleEnum.VOUCHERS)
  @Get(IMPORTED_VOUCHERS_PATH)
  @ApiOkResponse({ type: GetPaginatedDto(ImportedVoucherDto) })
  async getImportedVouchers(@Query() query: ImportedVouchersQuery): Promise<Paginator<ImportedVoucherDto>> {
    const { data, total } = await this.holdingsService.getImportedVouchers(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @ManualTenantTransaction()
  @Needs.all(CentreModuleEnum.VOUCHERS)
  @Get(VOUCHER_PDF_PATH)
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  getVoucherPdf(@Param(VOUCHER_PARAM, ParseUUIDPipe) voucherId: string): Promise<StreamableFile> {
    return this.voucherFiles.downloadForStaff(voucherId)
  }
}
