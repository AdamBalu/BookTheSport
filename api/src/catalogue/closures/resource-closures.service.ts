import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma, ResourceClosure } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { addDays, instantAt, localPartsOf } from '../availability/local-time'
import { CatalogueScope } from '../catalogue-scope'
import { HoursScope } from '../opening-hours/hours-scope'
import { rethrowOverlap } from '../opening-hours/overlap'
import { invalidWindow, MAX_SPAN_DAYS, ResourceLookup } from '../opening-hours/resource-lookup'
import { CLOSURE_IMPACT, ClosureImpact, ClosureWindow, SavedClosure } from './closure-impact.port'
import {
  ClosureImpactDto,
  ClosureImpactQueryDto,
  ClosureWindowDto,
  ResourceClosureDto,
  ResourceClosureQueryDto,
  SaveResourceClosureDto,
} from './resource-closures.dto'
import { ClosureLocalParts, ResourceClosuresMapper } from './resource-closures.mapper'

const NO_OVERLAP_CONSTRAINT = 'catalogue_resource_closure_no_overlap'
const ORDER_BY: Prisma.ResourceClosureOrderByWithRelationInput[] = [{ startsAt: 'asc' }, { id: 'asc' }]

const overlap = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.RESOURCE_CLOSURE_OVERLAP,
    'Another closure of this resource already covers part of this time.',
  )

const closurePast = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.RESOURCE_CLOSURE_PAST,
    'A closure that has ended cannot be changed.',
  )

/** The window as exact instants (NFR-8). */
interface Instants {
  startsAt: Date
  endsAt: Date
}

/**
 * RES-2 / RES-7 closures of one resource between two instants (design §2.6, §6). The web sends centre-local parts, the
 * api converts them in `local-time.ts` (ADR-0037 draft), so a closure crosses midnight or a DST night freely. Every
 * write calls the `CLOSURE_IMPACT` port inside the request transaction: a failing port rolls the closure back, and the
 * port's count is the answer's `affectedBookingCount`. A closure never cancels anything. Soft-deleted: every read names
 * `deletedAt: null` itself and never goes through a relation `include` (review of T1).
 */
@Injectable()
export class ResourceClosuresService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: HoursScope,
    private readonly catalogue: CatalogueScope,
    private readonly resources: ResourceLookup,
    @Inject(CLOSURE_IMPACT) private readonly impact: ClosureImpact,
    private readonly audit: AuditService,
    private readonly mapper: ResourceClosuresMapper,
  ) {}

  /** Runs in the request transaction, so the page and the count are one snapshot. */
  async getAll(query: ResourceClosureQueryDto): Promise<{ data: ResourceClosureDto[]; total: number }> {
    if (query.resourceId !== undefined) await this.resources.get(query.resourceId)
    const where: Prisma.ResourceClosureWhereInput = {
      deletedAt: null,
      endsAt: { gt: query.endsAfter !== undefined ? new Date(query.endsAfter) : new Date() },
      ...(query.resourceId !== undefined ? { resourceId: query.resourceId } : {}),
    }
    const closures = await this.txHost.tx.resourceClosure.findMany({
      where,
      orderBy: ORDER_BY,
      take: query.pageSize,
      skip: query.pageNumber * query.pageSize,
    })
    const total = await this.txHost.tx.resourceClosure.count({ where })
    // One batched count for the page, in the request transaction.
    const counts = await this.impact.countAffectedMany(
      this.txHost.tx,
      closures.map((closure) => this.windowOf(closure)),
    )
    return { data: closures.map((closure, i) => this.toDto(closure, counts[i] ?? 0)), total }
  }

  /** The dialog's banner: the total of active bookings the window overlaps, read-only. */
  async getImpact(query: ClosureImpactQueryDto): Promise<ClosureImpactDto> {
    const instants = this.instantsOf(query)
    await this.resources.get(query.resourceId)
    const edited = query.excludeClosureId !== undefined ? await this.getActive(query.excludeClosureId) : null
    const window: ClosureWindow = {
      resourceId: query.resourceId,
      ...instants,
      ...(edited !== null ? { excludeClosureId: edited.id } : {}),
    }
    return { affectedBookingCount: await this.impact.countAffected(this.txHost.tx, window) }
  }

  async create(dto: SaveResourceClosureDto): Promise<ResourceClosureDto> {
    await this.catalogue.lock()
    const instants = this.futureInstantsOf(dto)
    await this.checkResource(dto.resourceId)
    if (await this.overlaps(dto.resourceId, instants, null)) throw overlap()
    const data = this.mapper.createResourceClosureFromDto(dto, {
      ...instants,
      centreId: this.scope.centre().id,
      updatedBy: this.scope.updatedBy(),
    })
    const created = await this.txHost.tx.resourceClosure
      .create({ data })
      .catch((err: unknown) => rethrowOverlap(err, NO_OVERLAP_CONSTRAINT, overlap))
    const affectedBookingCount = await this.impact.closureSaved(this.txHost.tx, this.savedOf(created), null)
    await this.audit.record(this.txHost.tx, {
      entityType: 'ResourceClosure',
      entityId: created.id,
      oldValues: null,
      newValues: { ...this.mapper.mapResourceClosureToAudit(created) },
    })
    return this.toDto(created, affectedBookingCount)
  }

  /** A full replacement; an unchanged body writes nothing, audits nothing and only counts. */
  async update(closureId: string, dto: SaveResourceClosureDto): Promise<ResourceClosureDto> {
    await this.catalogue.lock()
    const existing = await this.getActive(closureId)
    if (existing.endsAt.getTime() <= Date.now()) throw closurePast()
    const instants = this.futureInstantsOf(dto)
    const previous = this.mapper.mapResourceClosureToAudit(existing)
    const next = this.mapper.mapResourceClosureToAudit({
      ...instants,
      resourceId: dto.resourceId,
      reasonKind: this.mapper.mapClosureReasonKindFromDto(dto.reasonKind),
      reason: dto.reason,
    })
    if (JSON.stringify(previous) === JSON.stringify(next)) {
      const window = { ...this.windowOf(existing), excludeClosureId: existing.id }
      return this.toDto(existing, await this.impact.countAffected(this.txHost.tx, window))
    }
    await this.checkResource(dto.resourceId)
    if (await this.overlaps(dto.resourceId, instants, existing.id)) throw overlap()
    const updated = await this.txHost.tx.resourceClosure
      .update({
        where: { centreId_id: { centreId: existing.centreId, id: existing.id }, deletedAt: null },
        data: this.mapper.mutateResourceClosureFromDto(dto, { ...instants, updatedBy: this.scope.updatedBy() }),
      })
      .catch((err: unknown) => rethrowOverlap(err, NO_OVERLAP_CONSTRAINT, overlap))
    const affectedBookingCount = await this.impact.closureSaved(
      this.txHost.tx,
      this.savedOf(updated),
      this.windowOf(existing),
    )
    await this.audit.record(this.txHost.tx, {
      entityType: 'ResourceClosure',
      entityId: existing.id,
      oldValues: { ...previous },
      newValues: { ...this.mapper.mapResourceClosureToAudit(updated) },
    })
    return this.toDto(updated, affectedBookingCount)
  }

  /** Soft delete: the closure stops counting (and, once bookings exist, stops flagging them, design §2.7). */
  async delete(closureId: string): Promise<void> {
    await this.catalogue.lock()
    const existing = await this.getActive(closureId)
    if (existing.endsAt.getTime() <= Date.now()) throw closurePast()
    // `deletedAt: null` again: a concurrent delete that won makes this one P2025 → 404, never a second entry.
    await this.txHost.tx.resourceClosure.softDelete({
      centreId_id: { centreId: existing.centreId, id: existing.id },
      deletedAt: null,
    })
    await this.impact.closureRemoved(this.txHost.tx, existing.id)
    await this.audit.record(this.txHost.tx, {
      entityType: 'ResourceClosure',
      entityId: existing.id,
      oldValues: { ...this.mapper.mapResourceClosureToAudit(existing) },
      newValues: null,
    })
  }

  /** An active closure of this centre; deleted, unknown or another centre's → P2025 404 (XC-3). */
  private getActive(closureId: string): Promise<ResourceClosure> {
    return this.txHost.tx.resourceClosure.findUniqueOrThrow({
      where: { centreId_id: { centreId: this.scope.centre().id, id: closureId }, deletedAt: null },
    })
  }

  /** The resource exists here (404 otherwise) and is not archived. */
  private async checkResource(resourceId: string): Promise<void> {
    const resource = await this.resources.get(resourceId)
    if (resource.archivedAt !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CATALOGUE_ITEM_ARCHIVED,
        'An archived resource cannot get a closure.',
      )
    }
  }

  /** The pre-check: an active closure of the resource sharing an instant. The exclusion constraint backs it. */
  private async overlaps(
    resourceId: string,
    { startsAt, endsAt }: Instants,
    excludeId: string | null,
  ): Promise<boolean> {
    const clash = await this.txHost.tx.resourceClosure.findFirst({
      where: {
        resourceId,
        deletedAt: null,
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
        ...(excludeId !== null ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    })
    return clash !== null
  }

  /** The local parts as instants in the centre's zone: start before end, at most 366 days. */
  private instantsOf(window: ClosureWindowDto): Instants {
    const tz = this.scope.timezone()
    const startsAt = instantAt(window.startsOn, window.startsAtMinute, tz)
    const endsAt = instantAt(window.endsOn, window.endsAtMinute, tz)
    if (startsAt.getTime() >= endsAt.getTime()) throw invalidWindow('The closure must end after it starts.')
    const latestEnd = instantAt(addDays(window.startsOn, MAX_SPAN_DAYS), window.startsAtMinute, tz)
    if (endsAt.getTime() > latestEnd.getTime()) throw invalidWindow('A closure lasts at most 366 days.')
    return { startsAt, endsAt }
  }

  /** A saved closure also ends after now. */
  private futureInstantsOf(window: ClosureWindowDto): Instants {
    const instants = this.instantsOf(window)
    if (instants.endsAt.getTime() <= Date.now()) throw invalidWindow('The closure must end in the future.')
    return instants
  }

  private windowOf(closure: ResourceClosure): ClosureWindow {
    return { resourceId: closure.resourceId, startsAt: closure.startsAt, endsAt: closure.endsAt }
  }

  private savedOf(closure: ResourceClosure): SavedClosure {
    return { ...this.windowOf(closure), closureId: closure.id, reasonKind: closure.reasonKind, reason: closure.reason }
  }

  private localPartsOf(closure: ResourceClosure): ClosureLocalParts {
    const tz = this.scope.timezone()
    const start = localPartsOf(closure.startsAt, tz)
    const end = localPartsOf(closure.endsAt, tz)
    return { startsOn: start.date, startsAtMinute: start.minute, endsOn: end.date, endsAtMinute: end.minute }
  }

  private toDto(closure: ResourceClosure, affectedBookingCount: number): ResourceClosureDto {
    return this.mapper.mapResourceClosureToDto(closure, { affectedBookingCount, local: this.localPartsOf(closure) })
  }
}
