import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { GetPaginatedDto, Paginator } from '../../common/dto/paginator.dto'
import { createPaginatedDto } from '../../utils/paginator.utils'
import {
  ARCHIVE_PATH,
  PRICE_LIST_PARAM,
  PRICE_LISTS_PATH,
  PRICE_LISTS_TAG,
  PRICING_PATH,
  PUBLISH_PATH,
} from '../config'
import {
  CreatePriceListDto,
  PriceListDto,
  PriceListQueryDto,
  PriceListSummaryDto,
  SavePriceListDto,
} from './price-lists.dto'
import { PriceListsService } from './price-lists.service'

const PRICE_LIST_PATH = `${PRICE_LISTS_PATH}/:${PRICE_LIST_PARAM}`

/** PRC-1 / PRC-2 / XC-26: reception and the customer card read the price lists, the centre admin manages them (§4). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(PRICE_LISTS_TAG)
@Controller(PRICING_PATH)
export class PriceListsController {
  constructor(private readonly priceListsService: PriceListsService) {}

  @Get(PRICE_LISTS_PATH)
  @ApiOkResponse({ type: GetPaginatedDto(PriceListSummaryDto) })
  @ApiNotFoundResponse({ type: ErrorDto })
  async getAll(@Query() query: PriceListQueryDto): Promise<Paginator<PriceListSummaryDto>> {
    const { data, total } = await this.priceListsService.getAll(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @Get(PRICE_LIST_PATH)
  @ApiOkResponse({ type: PriceListDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  get(@Param(PRICE_LIST_PARAM, ParseUUIDPipe) priceListId: string): Promise<PriceListDto> {
    return this.priceListsService.get(priceListId)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(PRICE_LISTS_PATH)
  @ApiCreatedResponse({ type: PriceListDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  create(@Body() body: CreatePriceListDto): Promise<PriceListDto> {
    return this.priceListsService.create(body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Put(PRICE_LIST_PATH)
  @ApiOkResponse({ type: PriceListDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  replace(
    @Param(PRICE_LIST_PARAM, ParseUUIDPipe) priceListId: string,
    @Body() body: SavePriceListDto,
  ): Promise<PriceListDto> {
    return this.priceListsService.replace(priceListId, body)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(`${PRICE_LIST_PATH}/${PUBLISH_PATH}`)
  @ApiOkResponse({ type: PriceListDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  publish(@Param(PRICE_LIST_PARAM, ParseUUIDPipe) priceListId: string): Promise<PriceListDto> {
    return this.priceListsService.publish(priceListId)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Post(`${PRICE_LIST_PATH}/${ARCHIVE_PATH}`)
  @ApiOkResponse({ type: PriceListDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(200)
  archive(@Param(PRICE_LIST_PARAM, ParseUUIDPipe) priceListId: string): Promise<PriceListDto> {
    return this.priceListsService.archive(priceListId)
  }

  @Access.staff(StaffRoleEnum.CENTRE_ADMIN)
  @Delete(PRICE_LIST_PATH)
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(204)
  delete(@Param(PRICE_LIST_PARAM, ParseUUIDPipe) priceListId: string): Promise<void> {
    return this.priceListsService.delete(priceListId)
  }
}
