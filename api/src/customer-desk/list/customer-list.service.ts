import { Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { GroupJoinRule } from '../../../generated/prisma'
import { LIVE_PROFILE } from '../../customer/live-profile'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CustomerSearchRepository } from '../search/customer-search.repository'
import { CustomerSearchService } from '../search/customer-search.service'
import { CustomerListQueryDto, CustomerRowDto } from './customer-list.dto'
import { CustomerListMapper } from './customer-list.mapper'

/**
 * CUS-6 "Celý seznam" (customers design §4.2, §8.1): the customers of the centre by folded last name, first name and
 * id, optionally narrowed by the search query (no 8-row cap) and by the members of one group valid today.
 */
@Injectable()
export class CustomerListService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly search: CustomerSearchService,
    private readonly repository: CustomerSearchRepository,
    private readonly mapper: CustomerListMapper,
  ) {}

  /** One snapshot: the page, its total and the centre's total agree. */
  @Transactional()
  async getAll(query: CustomerListQueryDto): Promise<{ data: CustomerRowDto[]; total: number; centreTotal: number }> {
    const criteria = query.q === undefined ? undefined : this.search.criteriaFor(query.q)
    const groupId = query.groupId === undefined ? null : await this.groupFilter(query.groupId)
    const centreTotal = await this.txHost.tx.customerProfile.count({ where: { ...LIVE_PROFILE, deletedAt: null } })
    if (criteria === null) return { data: [], total: 0, centreTotal }
    const now = new Date()
    const frame = this.search.frameFor(now, groupId)
    const page = { limit: query.pageSize, offset: query.pageNumber * query.pageSize }
    const { rows, total } =
      criteria === undefined
        ? await this.repository.listByName(frame, page)
        : await this.repository.search(criteria, frame, { order: 'name', ...page })
    const matches = await this.search.load(rows, now)
    return { data: matches.map(({ profile, extra }) => this.mapper.toRow(profile, extra)), total, centreTotal }
  }

  /** The group to filter by: 404 for an unknown or another centre's group (RLS); the default group filters nothing. */
  private async groupFilter(groupId: string): Promise<string | null> {
    const group = await this.txHost.tx.customerGroup.findUniqueOrThrow({
      where: { id: groupId },
      select: { joinRule: true },
    })
    return group.joinRule === GroupJoinRule.automatic ? null : groupId
  }
}
