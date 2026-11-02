import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { Needs } from '../../tenancy/needs.decorator'
import { ARCHIVE_PATH, ITEMS_PATH, PRODUCT_PARAM, PRODUCTS_TAG, RESTORE_PATH } from '../config'
import { CreateProductDto, ProductDto, ProductQueryDto, ReplaceProductItemsDto, UpdateProductDto } from './products.dto'
import { ProductsService } from './products.service'

const PRODUCT_PATH = `:${PRODUCT_PARAM}`

/** PAS-1, MEM-1, VOU-1: the centre admin's passes, memberships and gift vouchers (passes design §2.1, §7). */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@ApiTags(PRODUCTS_TAG)
@Needs.any(CentreModuleEnum.PASSES, CentreModuleEnum.VOUCHERS)
@Controller(PRODUCTS_TAG)
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  @ApiOkResponse({ type: [ProductDto] })
  getAll(@Query() query: ProductQueryDto): Promise<ProductDto[]> {
    return this.productsService.getAll(query)
  }

  @Post()
  @ApiCreatedResponse({ type: ProductDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@Body() body: CreateProductDto): Promise<ProductDto> {
    return this.productsService.create(body)
  }

  @Patch(PRODUCT_PATH)
  @ApiOkResponse({ type: ProductDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  update(@Param(PRODUCT_PARAM, ParseUUIDPipe) productId: string, @Body() body: UpdateProductDto): Promise<ProductDto> {
    return this.productsService.update(productId, body)
  }

  @Put(`${PRODUCT_PATH}/${ITEMS_PATH}`)
  @ApiOkResponse({ type: ProductDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  replaceItems(
    @Param(PRODUCT_PARAM, ParseUUIDPipe) productId: string,
    @Body() body: ReplaceProductItemsDto,
  ): Promise<ProductDto> {
    return this.productsService.replaceItems(productId, body)
  }

  @Post(`${PRODUCT_PATH}/${ARCHIVE_PATH}`)
  @ApiOkResponse({ type: ProductDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @HttpCode(200)
  archive(@Param(PRODUCT_PARAM, ParseUUIDPipe) productId: string): Promise<ProductDto> {
    return this.productsService.archive(productId)
  }

  @Post(`${PRODUCT_PATH}/${RESTORE_PATH}`)
  @ApiOkResponse({ type: ProductDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  restore(@Param(PRODUCT_PARAM, ParseUUIDPipe) productId: string): Promise<ProductDto> {
    return this.productsService.restore(productId)
  }
}
