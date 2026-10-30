import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { OpeningException, Prisma } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { fromLocalDate } from '../availability/local-time'
import { CatalogueScope } from '../catalogue-scope'
import { HoursScope } from './hours-scope'
import { OpeningExceptionDto, OpeningExceptionQueryDto, SaveOpeningExceptionDto } from './opening-exceptions.dto'
import { OpeningExceptionKindEnum } from './opening-exceptions.enum'
import { OpeningExceptionsMapper } from './opening-exceptions.mapper'
import { rethrowOverlap } from './overlap'
import { invalidHours, invalidWindow, MAX_SPAN_DAYS, ResourceLookup } from './resource-lookup'

const DAY_MS = 86_400_000
const NO_OVERLAP_CONSTRAINT = 'catalogue_opening_exception_no_overlap'
const ORDER_BY: Prisma.OpeningExceptionOrderByWithRelationInput[] = [{ dateFrom: 'asc' }, { id: 'asc' }]

const overlap = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.OPENING_EXCEPTION_OVERLAP,
    'Another exception of the same scope already covers some of these dates.',
  )

const exceptionPast = (message: string) =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.OPENING_EXCEPTION_PAST, message)

/**
 * RES-2 date exceptions of the centre or one resource (design §2.5): no two active ones of a scope overlap (pre-check
 * here, exclusion constraint behind it), and one that ended before today is immutable. Soft-deleted (ERD Choice 7), so
 * every read names `deletedAt: null` itself and never goes through a relation `include`, which the soft-delete
 * extension does not filter (review of T1).
 */
@Injectable()
export class OpeningExceptionsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: HoursScope,
    private readonly catalogue: CatalogueScope,
    private readonly resources: ResourceLookup,
    private readonly audit: AuditService,
    private readonly mapper: OpeningExceptionsMapper,
  ) {}

  /** Runs in the request transaction, so the page and the count are one snapshot. */
  async getAll(query: OpeningExceptionQueryDto): Promise<{ data: OpeningExceptionDto[]; total: number }> {
    if (query.resourceId !== undefined) await this.resources.get(query.resourceId)
    const where: Prisma.OpeningExceptionWhereInput = {
      deletedAt: null,
      dateTo: { gte: fromLocalDate(query.endsOnOrAfter ?? this.scope.today()) },
      ...(query.resourceId !== undefined ? { resourceId: query.resourceId } : {}),
    }
    const exceptions = await this.txHost.tx.openingException.findMany({
      where,
      orderBy: ORDER_BY,
      take: query.pageSize,
      skip: query.pageNumber * query.pageSize,
    })
    const total = await this.txHost.tx.openingException.count({ where })
    return { data: this.mapper.mapArrayOpeningExceptionToDto(exceptions), total }
  }

  async create(dto: SaveOpeningExceptionDto): Promise<OpeningExceptionDto> {
    await this.catalogue.lock()
    await this.check(dto, null)
    const data = this.mapper.createOpeningExceptionFromDto(dto, {
      centreId: this.scope.centre().id,
      updatedBy: this.scope.updatedBy(),
    })
    const created = await this.txHost.tx.openingException
      .create({ data })
      .catch((err: unknown) => rethrowOverlap(err, NO_OVERLAP_CONSTRAINT, overlap))
    await this.audit.record(this.txHost.tx, {
      entityType: 'OpeningException',
      entityId: created.id,
      oldValues: null,
      newValues: { ...this.mapper.mapOpeningExceptionToAudit(created) },
    })
    return this.mapper.mapOpeningExceptionToDto(created)
  }

  /** A full replacement; an unchanged body writes nothing and audits nothing. */
  async update(exceptionId: string, dto: SaveOpeningExceptionDto): Promise<OpeningExceptionDto> {
    await this.catalogue.lock()
    const existing = await this.getActive(exceptionId)
    this.checkNotPast(existing)
    const previous = this.mapper.mapOpeningExceptionToAudit(existing)
    const next = this.mapper.mapSaveOpeningExceptionToAudit(dto)
    if (JSON.stringify(previous) === JSON.stringify(next)) return this.mapper.mapOpeningExceptionToDto(existing)
    await this.check(dto, existing.id)
    const updated = await this.txHost.tx.openingException
      .update({
        where: { centreId_id: { centreId: existing.centreId, id: existing.id }, deletedAt: null },
        data: this.mapper.mutateOpeningExceptionFromDto(dto, { updatedBy: this.scope.updatedBy() }),
      })
      .catch((err: unknown) => rethrowOverlap(err, NO_OVERLAP_CONSTRAINT, overlap))
    await this.audit.record(this.txHost.tx, {
      entityType: 'OpeningException',
      entityId: existing.id,
      oldValues: { ...previous },
      newValues: { ...this.mapper.mapOpeningExceptionToAudit(updated) },
    })
    return this.mapper.mapOpeningExceptionToDto(updated)
  }

  /** Soft delete (ERD Choice 7): the row stays for the audit trail and stops counting at once. */
  async delete(exceptionId: string): Promise<void> {
    await this.catalogue.lock()
    const existing = await this.getActive(exceptionId)
    this.checkNotPast(existing)
    // `deletedAt: null` again: a concurrent delete that won makes this one P2025 → 404, never a second entry.
    await this.txHost.tx.openingException.softDelete({
      centreId_id: { centreId: existing.centreId, id: existing.id },
      deletedAt: null,
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'OpeningException',
      entityId: existing.id,
      oldValues: { ...this.mapper.mapOpeningExceptionToAudit(existing) },
      newValues: null,
    })
  }

  /** An active exception of this centre; deleted, unknown or another centre's → P2025 404 (XC-3). */
  private getActive(exceptionId: string): Promise<OpeningException> {
    return this.txHost.tx.openingException.findUniqueOrThrow({
      where: { centreId_id: { centreId: this.scope.centre().id, id: exceptionId }, deletedAt: null },
    })
  }

  private checkNotPast(exception: OpeningException): void {
    if (this.mapper.mapOpeningExceptionToAudit(exception).dateTo < this.scope.today()) {
      throw exceptionPast('An exception that ended before today cannot be changed.')
    }
  }

  /** The window, the kind rules, the resource, the past and the overlap, in that order. */
  private async check(dto: SaveOpeningExceptionDto, excludeId: string | null): Promise<void> {
    const span = (fromLocalDate(dto.dateTo).getTime() - fromLocalDate(dto.dateFrom).getTime()) / DAY_MS
    if (span < 0) throw invalidWindow('The exception must not end before it starts.')
    if (span > MAX_SPAN_DAYS) throw invalidWindow('An exception spans at most 366 days.')
    this.checkKind(dto)
    if (dto.resourceId !== null) await this.resources.get(dto.resourceId)
    if (dto.dateTo < this.scope.today()) throw exceptionPast('An exception cannot end before today.')
    if (await this.overlaps(dto, excludeId)) throw overlap()
  }

  /** The pre-check: an active exception of the same scope sharing a date. The exclusion constraint backs it. */
  private async overlaps(dto: SaveOpeningExceptionDto, excludeId: string | null): Promise<boolean> {
    const clash = await this.txHost.tx.openingException.findFirst({
      where: {
        resourceId: dto.resourceId,
        deletedAt: null,
        dateFrom: { lte: fromLocalDate(dto.dateTo) },
        dateTo: { gte: fromLocalDate(dto.dateFrom) },
        ...(excludeId !== null ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    })
    return clash !== null
  }

  private checkKind(dto: SaveOpeningExceptionDto): void {
    if (dto.range && dto.range.opensMinute >= dto.range.closesMinute) {
      throw invalidHours('The changed hours must open before they close.')
    }
    switch (dto.kind) {
      case OpeningExceptionKindEnum.CLOSED_DAY:
        if (dto.range) throw invalidHours('A closed day has no hours.')
        break
      case OpeningExceptionKindEnum.CHANGED_HOURS:
        if (!dto.range) throw invalidHours('Changed hours need a range.')
        break
      case OpeningExceptionKindEnum.PUBLIC_HOLIDAY:
        if (dto.resourceId !== null) throw invalidHours('A public holiday applies to the whole centre.')
        break
    }
  }
}
