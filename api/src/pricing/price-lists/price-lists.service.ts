import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import { randomUUID } from 'node:crypto'

import { GroupJoinRule, PriceList, PriceListStatus, Prisma } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { addDays, fromLocalDate, LocalDate, toLocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { exclusionViolation } from '../../common/exceptions/exclusion-violation'
import { uniqueViolationFields } from '../../common/exceptions/unique-violation'
import { CustomLogger } from '../../logging/logger.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { PricingScope } from '../pricing-scope'
import { incompleteRows, supersedeProblem, validatePriceListBody } from './price-list.rules'
import {
  CreatePriceListDto,
  PriceListDto,
  PriceListQueryDto,
  PriceListSummaryDto,
  SavePriceListDto,
} from './price-lists.dto'
import { PriceListExtra, PriceListsMapper, PriceListWithGrid } from './price-lists.mapper'

/** Design §2.3: non-archived lists per activity. */
const LISTS_PER_ACTIVITY_MAX = 30
const OVERLAP_CONSTRAINT = 'pricing_price_list_no_overlap'

const WITH_GRID = { rows: { include: { cells: true } }, surcharges: true } as const
const ORDER_BY: Prisma.PriceListOrderByWithRelationInput[] = [{ validFrom: 'asc' }, { id: 'asc' }]

const conflict = (code: ErrorCodeEnum, message: string, details?: string[]) =>
  new AppException(HttpStatus.CONFLICT, code, message, details)

const published = () =>
  conflict(ErrorCodeEnum.PRICE_LIST_PUBLISHED, 'A published or archived price list cannot be changed.')
const superseded = () =>
  conflict(
    ErrorCodeEnum.PRICE_LIST_SUPERSEDED,
    'Only a published price list of the same activity that has no published successor can be superseded.',
  )
const draftExists = () =>
  conflict(ErrorCodeEnum.PRICE_LIST_DRAFT_EXISTS, 'This price list already has an open draft that supersedes it.')
const overlap = (priceListId?: string) =>
  conflict(
    ErrorCodeEnum.PRICE_LIST_OVERLAP,
    'Another published price list of this activity with the same filter covers some of these dates.',
    priceListId === undefined ? undefined : [priceListId],
  )

/**
 * PRC-1 / PRC-2 / PRC-4 / PRC-7 / XC-26: effective-dated price lists (design §2.3, §5, ADR-0044). A draft is
 * replaced whole or deleted; publish freezes it; a published list changes only through a superseding draft published
 * from today or later, which closes or archives its predecessor in the same transaction; archive, never delete.
 * Every write locks the centre's configuration first. Runs in the request transaction.
 */
@Injectable()
export class PriceListsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: PricingScope,
    private readonly audit: AuditService,
    private readonly mapper: PriceListsMapper,
    private readonly logger: CustomLogger,
  ) {}

  /** The page and the count are one snapshot (the request transaction). Another centre's activity → 404 (XC-3). */
  async getAll(query: PriceListQueryDto): Promise<{ data: PriceListSummaryDto[]; total: number }> {
    const activity = await this.findActivity(query.activityId)
    const where: Prisma.PriceListWhereInput = {
      activityId: activity.id,
      ...(query.includeArchived === true ? {} : { status: { not: PriceListStatus.archived } }),
    }
    const lists = await this.txHost.tx.priceList.findMany({
      where,
      orderBy: ORDER_BY,
      take: query.pageSize,
      skip: query.pageNumber * query.pageSize,
    })
    const total = await this.txHost.tx.priceList.count({ where })
    const extras = await this.extrasOf(lists.map((list) => list.id))
    return { data: this.mapper.mapArrayPriceListToSummaryDto(lists, extras), total }
  }

  /** Every status: an archived list stays readable. Another centre's id → 404 (XC-3). */
  async get(priceListId: string): Promise<PriceListDto> {
    const list = await this.findList(priceListId)
    const extras = await this.extrasOf([list.id])
    return this.mapper.mapPriceListToDto(list, extras.get(list.id) ?? { supersededById: null })
  }

  /** A new draft (XC-27: imports land here too); with `supersedesId`, the edit of a published list. */
  async create(dto: CreatePriceListDto): Promise<PriceListDto> {
    await this.scope.lock()
    const activity = await this.findActivity(dto.activityId)
    if (activity.archivedAt !== null) throw this.archivedActivity()
    const active = await this.txHost.tx.priceList.count({
      where: { activityId: activity.id, status: { not: PriceListStatus.archived } },
    })
    if (active >= LISTS_PER_ACTIVITY_MAX) {
      throw conflict(ErrorCodeEnum.PRICING_LIMIT_REACHED, 'The activity already has the maximum number of price lists.')
    }
    const predecessor = dto.supersedesId === null ? null : await this.supersedable(dto.supersedesId, activity.id)
    await this.checkBody(dto, predecessor)
    const centreId = this.scope.centreId()
    const updatedBy = this.scope.updatedBy()
    const data = this.mapper.createPriceListFromDto(dto, {
      centreId,
      activityId: activity.id,
      supersedesId: predecessor?.id ?? null,
      updatedBy,
    })
    let created: PriceList
    try {
      created = await this.txHost.tx.priceList.create({ data })
    } catch (err: unknown) {
      // Only the partial unique `pricing_price_list_one_draft_per_source` can fire (the other is `(centre_id, id)`).
      if (uniqueViolationFields(err) !== null) throw draftExists()
      throw err
    }
    await this.writeChildren(created.id, dto)
    const saved = await this.findList(created.id)
    await this.audit.record(this.txHost.tx, {
      entityType: 'PriceList',
      entityId: created.id,
      // An edit of a published list says what it changes (ADM-5, XC-26): the log reads the old price against this one.
      oldValues: predecessor === null ? null : this.mapper.mapPriceListToAudit(predecessor),
      newValues: this.mapper.mapPriceListToAudit(saved),
    })
    return this.get(created.id)
  }

  /** A draft only, replaced whole; one entry with the changed fields, none when nothing changed. */
  async replace(priceListId: string, dto: SavePriceListDto): Promise<PriceListDto> {
    const list = await this.lockedDraft(priceListId)
    const predecessor = list.supersedesId === null ? null : await this.findList(list.supersedesId)
    await this.checkBody(dto, predecessor)
    const before = this.mapper.mapPriceListToAudit(list)
    const after = {
      activityId: list.activityId,
      supersedesId: list.supersedesId,
      ...this.mapper.mapSavePriceListToAudit(dto),
    }
    if (JSON.stringify(before) === JSON.stringify(after)) return this.get(list.id)
    await this.deleteChildren(list.id)
    await this.txHost.tx.priceList.update({
      where: this.whereId(list.id),
      data: { ...this.mapper.mutatePriceListFromDto(dto), updatedBy: this.scope.updatedBy() },
    })
    await this.writeChildren(list.id, dto)
    await this.audit.record(this.txHost.tx, {
      entityType: 'PriceList',
      entityId: list.id,
      oldValues: before,
      newValues: after,
    })
    return this.get(list.id)
  }

  /** A draft only: nothing prices from it, so it goes with its grid. */
  async delete(priceListId: string): Promise<void> {
    await this.scope.lock()
    const list = await this.findList(priceListId)
    if (list.status !== PriceListStatus.draft) throw published()
    const before = this.mapper.mapPriceListToAudit(list)
    await this.deleteChildren(list.id)
    await this.txHost.tx.priceList.delete({ where: this.whereId(list.id) })
    await this.audit.record(this.txHost.tx, {
      entityType: 'PriceList',
      entityId: list.id,
      oldValues: before,
      newValues: null,
    })
  }

  /**
   * Freezes a draft (design §2.3): complete (≥ 1 row, each with a default-group cell), its activity and groups still
   * open, and in date: a superseding draft starts today or later and closes its predecessor the day before (or
   * archives it when the predecessor had not started by then); any other draft still runs today or later. No
   * published list of the activity with the same filter may overlap it: pre-checked, and the exclusion maps the race.
   * One entry on the list (`status`), one on the predecessor when it changed.
   */
  async publish(priceListId: string): Promise<PriceListDto> {
    const list = await this.lockedDraft(priceListId)
    const defaultGroupId = await this.defaultGroupId()
    const incomplete = list.rows.length === 0 ? [] : incompleteRows(this.sortedRows(list), defaultGroupId)
    if (list.rows.length === 0 || incomplete.length > 0) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.PRICE_LIST_INCOMPLETE,
        'A price list needs at least one row, and every row needs a price for the default group.',
        incomplete.map(String),
      )
    }
    const predecessor = list.supersedesId === null ? null : await this.supersedable(list.supersedesId, list.activityId)
    await this.checkGroups(
      list.rows.flatMap((row) => row.cells.map((cell) => cell.groupId)),
      predecessor,
    )
    const today = this.scope.today()
    const validFrom = toLocalDate(list.validFrom)
    const validTo = list.validTo === null ? null : toLocalDate(list.validTo)
    if (predecessor !== null && validFrom < today) {
      throw conflict(ErrorCodeEnum.PRICE_LIST_PAST, 'A superseding price list must start today or later.')
    }
    if (predecessor === null && validTo !== null && validTo < today) {
      throw conflict(ErrorCodeEnum.PRICE_LIST_PAST, 'A price list that ended before today cannot be published.')
    }
    if (predecessor !== null) this.checkSupersede(predecessor, list)
    const predecessorChange = predecessor === null ? null : await this.closePredecessor(predecessor, validFrom)
    const overlapping = await this.overlaps(list, validFrom, validTo)
    if (overlapping !== null) throw overlap(overlapping)
    try {
      await this.txHost.tx.priceList.update({
        where: this.whereId(list.id),
        data: { status: PriceListStatus.published, updatedBy: this.scope.updatedBy() },
      })
    } catch (err: unknown) {
      // The race the lock rules out within the api (another writer, a restore): 23P01, Prisma P2039 on both adapters.
      const violated = exclusionViolation(err)
      if (violated === OVERLAP_CONSTRAINT || violated === '') throw overlap()
      throw err
    }
    await this.audit.record(this.txHost.tx, {
      entityType: 'PriceList',
      entityId: list.id,
      oldValues: { status: PriceListStatus.draft },
      newValues: { status: PriceListStatus.published },
    })
    if (predecessorChange !== null) await this.audit.record(this.txHost.tx, predecessorChange)
    return this.get(list.id)
  }

  /** A published list stops pricing (no restore: copy it into a new draft). Idempotent on an archived one. */
  async archive(priceListId: string): Promise<PriceListDto> {
    await this.scope.lock()
    const list = await this.findList(priceListId)
    if (list.status === PriceListStatus.draft) {
      throw conflict(ErrorCodeEnum.CONFLICT, 'A draft is deleted, not archived.')
    }
    if (list.status === PriceListStatus.published) {
      const draft = await this.txHost.tx.priceList.findFirst({
        where: { supersedesId: list.id, status: PriceListStatus.draft },
        select: { id: true },
      })
      if (draft !== null) {
        throw conflict(
          ErrorCodeEnum.PRICE_LIST_DRAFT_EXISTS,
          'This price list has an open draft that supersedes it; publish or delete the draft first.',
          [draft.id],
        )
      }
      await this.txHost.tx.priceList.update({
        where: this.whereId(list.id),
        data: { status: PriceListStatus.archived, updatedBy: this.scope.updatedBy() },
      })
      await this.audit.record(this.txHost.tx, {
        entityType: 'PriceList',
        entityId: list.id,
        oldValues: { status: list.status },
        newValues: { status: PriceListStatus.archived },
      })
    }
    return this.get(list.id)
  }

  /**
   * Under the configuration lock (taken first): the draft to change, its activity not archived. A published or
   * archived list → 409 PRICE_LIST_PUBLISHED; another centre's id → 404 (XC-3).
   */
  private async lockedDraft(priceListId: string): Promise<PriceListWithGrid> {
    await this.scope.lock()
    const list = await this.findList(priceListId)
    if (list.status !== PriceListStatus.draft) throw published()
    const activity = await this.findActivity(list.activityId)
    if (activity.archivedAt !== null) throw this.archivedActivity()
    return list
  }

  /**
   * The published list `supersedesId` names, of the same activity and without a published successor (else 409
   * PRICE_LIST_SUPERSEDED); an unknown or another centre's id → 404 (XC-3).
   */
  private async supersedable(supersedesId: string, activityId: string): Promise<PriceListWithGrid> {
    const predecessor = await this.findList(supersedesId)
    if (predecessor.status !== PriceListStatus.published || predecessor.activityId !== activityId) throw superseded()
    const successor = await this.txHost.tx.priceList.findFirst({
      where: { supersedesId: predecessor.id, status: PriceListStatus.published },
      select: { id: true },
    })
    if (successor !== null) throw superseded()
    return predecessor
  }

  /** The supersede rule (`supersedeProblem`): same filter, no uncovered tail; else 409 PRICE_LIST_SUPERSEDED. */
  private checkSupersede(predecessor: PriceList, successor: PriceList): void {
    const side = (list: PriceList) => ({
      validFrom: toLocalDate(list.validFrom),
      validTo: list.validTo === null ? null : toLocalDate(list.validTo),
      surfaceFilter: list.surfaceFilter,
      indoorFilter: list.indoorFilter,
    })
    const problem = supersedeProblem(side(predecessor), side(successor))
    if (problem === null) return
    throw conflict(
      ErrorCodeEnum.PRICE_LIST_SUPERSEDED,
      problem[0] === 'filter_changed'
        ? 'A superseding price list keeps the filter of the list it replaces; make a separate list instead.'
        : 'A superseding price list must run at least as long as the list it replaces; make a separate list for a temporary price.',
      problem,
    )
  }

  /**
   * The predecessor's change for a successor starting on `validFrom`, only when the two overlap (the supersede rule
   * makes the successor end no earlier): one that started earlier ends the day before
   * (when that is earlier than its own end), one that had not started by then is archived. The audit entry to record,
   * or null when nothing changed.
   */
  private async closePredecessor(predecessor: PriceList, validFrom: LocalDate) {
    const updatedBy = this.scope.updatedBy()
    const change = { entityType: 'PriceList' as const, entityId: predecessor.id }
    if (toLocalDate(predecessor.validFrom) >= validFrom) {
      await this.txHost.tx.priceList.update({
        where: this.whereId(predecessor.id),
        data: { status: PriceListStatus.archived, updatedBy },
      })
      return { ...change, oldValues: { status: predecessor.status }, newValues: { status: PriceListStatus.archived } }
    }
    const closedOn = addDays(validFrom, -1)
    const ownEnd = predecessor.validTo === null ? null : toLocalDate(predecessor.validTo)
    if (ownEnd !== null && ownEnd <= closedOn) return null
    await this.txHost.tx.priceList.update({
      where: this.whereId(predecessor.id),
      data: { validTo: fromLocalDate(closedOn), updatedBy },
    })
    return { ...change, oldValues: { validTo: ownEnd }, newValues: { validTo: closedOn } }
  }

  /** The id of a published list of the same activity and filter whose dates meet `[validFrom, validTo]`, or null. */
  private async overlaps(list: PriceList, validFrom: LocalDate, validTo: LocalDate | null): Promise<string | null> {
    const found = await this.txHost.tx.priceList.findFirst({
      where: {
        id: { not: list.id },
        activityId: list.activityId,
        status: PriceListStatus.published,
        surfaceFilter: list.surfaceFilter,
        indoorFilter: list.indoorFilter,
        OR: [{ validTo: null }, { validTo: { gte: fromLocalDate(validFrom) } }],
        ...(validTo === null ? {} : { validFrom: { lte: fromLocalDate(validTo) } }),
      },
      orderBy: ORDER_BY,
      select: { id: true },
    })
    return found?.id ?? null
  }

  /** The body rules, then the cells' groups. */
  private async checkBody(dto: SavePriceListDto, predecessor: PriceListWithGrid | null): Promise<void> {
    validatePriceListBody(dto, { currency: this.scope.currency() })
    await this.checkGroups(
      dto.rows.flatMap((row) => row.cells.map((cell) => cell.groupId)),
      predecessor,
    )
  }

  /**
   * Every cell's group is the centre's (else 404, XC-3) and not archived (409 CUSTOMER_GROUP_ARCHIVED), unless the
   * superseded list already priced it: an archived group's column runs its course (design §2.1, §2.4).
   */
  private async checkGroups(groupIds: string[], predecessor: PriceListWithGrid | null): Promise<void> {
    const ids = [...new Set(groupIds)]
    if (ids.length === 0) return
    const groups = await this.txHost.tx.customerGroup.findMany({
      where: { id: { in: ids } },
      select: { id: true, archivedAt: true },
    })
    if (groups.length !== ids.length) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'The customer group was not found.')
    }
    const carried = new Set(predecessor?.rows.flatMap((row) => row.cells.map((cell) => cell.groupId)) ?? [])
    if (groups.some((group) => group.archivedAt !== null && !carried.has(group.id))) {
      throw conflict(ErrorCodeEnum.CUSTOMER_GROUP_ARCHIVED, 'An archived customer group gets no new prices.')
    }
  }

  /**
   * The centre's default group. Every centre has one (migration backfill, centre creation); a centre created in the
   * deploy window between the two backfills has none until the second one runs, and is answered a clear 409.
   */
  private async defaultGroupId(): Promise<string> {
    const group = await this.txHost.tx.customerGroup.findFirst({
      where: { joinRule: GroupJoinRule.automatic },
      select: { id: true },
    })
    if (group !== null) return group.id
    this.logger.error({ message: 'The centre has no default customer group.', code: 'PRICING_NO_DEFAULT_GROUP' })
    throw conflict(
      ErrorCodeEnum.CONFLICT,
      'The centre has no default customer group yet, so no price list can be published; try again later.',
    )
  }

  private sortedRows(list: PriceListWithGrid) {
    return this.mapper.mapPriceListToDto(list, { supersededById: null }).rows
  }

  private async writeChildren(priceListId: string, dto: SavePriceListDto): Promise<void> {
    const children = this.mapper.createPriceListChildrenFromDto(dto, {
      centreId: this.scope.centreId(),
      priceListId,
      updatedBy: this.scope.updatedBy(),
      rowIds: dto.rows.map(() => randomUUID()),
    })
    await this.txHost.tx.priceRow.createMany({ data: children.rows })
    await this.txHost.tx.priceCell.createMany({ data: children.cells })
    await this.txHost.tx.surcharge.createMany({ data: children.surcharges })
  }

  private async deleteChildren(priceListId: string): Promise<void> {
    await this.txHost.tx.priceCell.deleteMany({ where: { row: { priceListId } } })
    await this.txHost.tx.priceRow.deleteMany({ where: { priceListId } })
    await this.txHost.tx.surcharge.deleteMany({ where: { priceListId } })
  }

  private findActivity(activityId: string) {
    return this.txHost.tx.activity.findUniqueOrThrow({
      where: { centreId_id: { centreId: this.scope.centreId(), id: activityId } },
      select: { id: true, archivedAt: true },
    })
  }

  private findList(priceListId: string): Promise<PriceListWithGrid> {
    return this.txHost.tx.priceList.findUniqueOrThrow({ where: this.whereId(priceListId), include: WITH_GRID })
  }

  private whereId(priceListId: string): Prisma.PriceListWhereUniqueInput {
    return { centreId_id: { centreId: this.scope.centreId(), id: priceListId } }
  }

  private archivedActivity(): AppException {
    return conflict(ErrorCodeEnum.CATALOGUE_ITEM_ARCHIVED, 'An archived activity gets no price list changes.')
  }

  /** `supersededById` of each list: its non-archived successor (the open draft or the published one), one query. */
  private async extrasOf(priceListIds: string[]): Promise<Map<string, PriceListExtra>> {
    const successors = await this.txHost.tx.priceList.findMany({
      where: { supersedesId: { in: priceListIds }, status: { not: PriceListStatus.archived } },
      orderBy: [{ status: 'desc' }, { id: 'asc' }],
      select: { id: true, supersedesId: true },
    })
    const extras = new Map<string, PriceListExtra>()
    for (const { id, supersedesId } of successors) {
      if (supersedesId !== null && !extras.has(supersedesId)) extras.set(supersedesId, { supersededById: id })
    }
    return extras
  }
}
