// agent-stack:sample-module (deletable) — see demo.module.ts for the removal checklist.
import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common'
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { Role } from '../auth/authorization/role.enum'
import { Roles } from '../auth/authorization/roles.decorator'
import { GetPaginatedDto, PaginatedQuery, Paginator } from '../common/dto/paginator.dto'
import { prepareTag } from '../utils/controller.utils'
import { createPaginatedDto } from '../utils/paginator.utils'
import { DemoItemDto, DemoItemPostReqDto } from './demo.dto'
import { DemoService } from './demo.service'

export const DEMO_TAG = 'demo'
export const ITEMS_TAG = 'items'

@Roles(Role.ProductsAdmin)
@ApiTags(prepareTag(DEMO_TAG, ITEMS_TAG))
@Controller(DEMO_TAG)
export class DemoController {
  constructor(private readonly demo: DemoService) {}

  @Get(ITEMS_TAG)
  @ApiOkResponse({ type: GetPaginatedDto(DemoItemDto) })
  async getAll(@Query() query: PaginatedQuery): Promise<Paginator<DemoItemDto>> {
    const { data, total } = await this.demo.getAll(query)
    return createPaginatedDto(data, query.pageSize, query.pageNumber, total)
  }

  @Get(`${ITEMS_TAG}/:id`)
  @ApiOkResponse({ type: DemoItemDto })
  get(@Param('id', ParseIntPipe) id: number): Promise<DemoItemDto> {
    return this.demo.get(id)
  }

  @Post(ITEMS_TAG)
  @HttpCode(201)
  @ApiCreatedResponse({ type: DemoItemDto })
  create(@Body() body: DemoItemPostReqDto): Promise<DemoItemDto> {
    return this.demo.create(body)
  }

  @Delete(`${ITEMS_TAG}/:id`)
  @HttpCode(204)
  @ApiNoContentResponse()
  delete(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return this.demo.delete(id)
  }
}
