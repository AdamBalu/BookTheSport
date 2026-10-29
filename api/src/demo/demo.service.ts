// agent-stack:sample-module (deletable) — see demo.module.ts for the removal checklist.
import { Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { PaginatedQuery } from '../common/dto/paginator.dto'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { DemoItemDto, DemoItemPostReqDto } from './demo.dto'
import { DemoMapper } from './demo.mapper'

@Injectable()
export class DemoService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly mapper: DemoMapper,
  ) {}

  // One transaction: the page and the total come from the same snapshot.
  @Transactional()
  async getAll(query: PaginatedQuery): Promise<{ data: DemoItemDto[]; total: number }> {
    const items = await this.txHost.tx.demoItem.findMany({
      orderBy: { id: 'asc' },
      skip: query.pageNumber * query.pageSize,
      take: query.pageSize,
    })
    const total = await this.txHost.tx.demoItem.count()
    return { data: this.mapper.mapArrayDemoItemToDto(items), total }
  }

  async get(id: number): Promise<DemoItemDto> {
    const item = await this.txHost.tx.demoItem.findUniqueOrThrow({ where: { id } })
    return this.mapper.mapDemoItemToDto(item)
  }

  async create(body: DemoItemPostReqDto): Promise<DemoItemDto> {
    const item = await this.txHost.tx.demoItem.create({ data: this.mapper.createDemoItemFromDto(body) })
    return this.mapper.mapDemoItemToDto(item)
  }

  async delete(id: number): Promise<void> {
    await this.txHost.tx.demoItem.softDelete({ id })
  }
}
