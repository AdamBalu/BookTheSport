import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { uniqueViolationFields } from '../../common/exceptions/unique-violation'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { fromLocalDate } from '../availability/local-time'
import { CatalogueScope } from '../catalogue-scope'
import { HoursScope } from './hours-scope'
import { OpeningScheduleQueryDto, OpeningSchedulesDto, SaveOpeningScheduleDto } from './opening-schedules.dto'
import { OpeningSchedulesMapper, OpeningScheduleWithHours } from './opening-schedules.mapper'
import { invalidHours, ResourceLookup } from './resource-lookup'

const WITH_HOURS = { hours: true } as const

const schedulePast = (message: string) =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.OPENING_SCHEDULE_PAST, message)

/**
 * RES-2 weekly hours as versions (design §2.4, ADR-0036 draft): a version from before today is immutable, a save from
 * today or later upserts that date's version of the scope (the centre, or one resource), and an upcoming version can
 * be deleted. Runs in the request transaction.
 */
@Injectable()
export class OpeningSchedulesService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: HoursScope,
    private readonly catalogue: CatalogueScope,
    private readonly resources: ResourceLookup,
    private readonly audit: AuditService,
    private readonly mapper: OpeningSchedulesMapper,
  ) {}

  /** The version in force today and the upcoming ones; an unknown or foreign `resourceId` → 404. */
  async getAll(query: OpeningScheduleQueryDto): Promise<OpeningSchedulesDto> {
    const resourceId = query.resourceId ?? null
    if (resourceId !== null) await this.resources.get(resourceId)
    return this.schedulesOf(resourceId)
  }

  /** `PUT`: one audit entry for a new version or a changed one, none when nothing changed. */
  async save(dto: SaveOpeningScheduleDto): Promise<OpeningSchedulesDto> {
    await this.catalogue.lock()
    this.checkDays(dto)
    if (dto.validFrom < this.scope.today()) {
      throw schedulePast('A schedule version from before today cannot be changed; save it from today or later.')
    }
    if (dto.resourceId !== null) await this.resources.get(dto.resourceId)
    const existing = await this.lockVersion(dto.resourceId, dto.validFrom)
    const next = this.mapper.mapSaveOpeningScheduleToAudit(dto)
    if (existing === null) {
      const created = await this.createVersion(dto)
      await this.audit.record(this.txHost.tx, {
        entityType: 'OpeningSchedule',
        entityId: created,
        oldValues: null,
        newValues: { ...next },
      })
    } else {
      const previous = this.mapper.mapOpeningScheduleToAudit(existing)
      if (JSON.stringify(previous) !== JSON.stringify(next)) {
        await this.replaceVersion(existing.id, dto)
        await this.audit.record(this.txHost.tx, {
          entityType: 'OpeningSchedule',
          entityId: existing.id,
          oldValues: { ...previous },
          newValues: { ...next },
        })
      }
    }
    return this.schedulesOf(dto.resourceId)
  }

  /**
   * Only an upcoming version (`validFrom` after today); its hours go with it. Nothing a customer holds refers to it.
   * Under the catalogue lock, like `save`: a save of the same version waits and then creates it anew, so it never
   * inserts hours for a schedule deleted under it (P2003).
   */
  async delete(scheduleId: string): Promise<void> {
    await this.catalogue.lock()
    const centreId = this.scope.centre().id
    const schedule = await this.txHost.tx.openingSchedule.findUniqueOrThrow({
      where: { centreId_id: { centreId, id: scheduleId }, deletedAt: null },
      include: WITH_HOURS,
    })
    const previous = this.mapper.mapOpeningScheduleToAudit(schedule)
    if (previous.validFrom <= this.scope.today()) {
      throw schedulePast('Only an upcoming schedule version can be deleted.')
    }
    await this.txHost.tx.openingHours.deleteMany({ where: { centreId, scheduleId: schedule.id } })
    await this.txHost.tx.openingSchedule.delete({ where: { centreId_id: { centreId, id: schedule.id } } })
    await this.audit.record(this.txHost.tx, {
      entityType: 'OpeningSchedule',
      entityId: schedule.id,
      oldValues: { ...previous },
      newValues: null,
    })
  }

  private async schedulesOf(resourceId: string | null): Promise<OpeningSchedulesDto> {
    const today = fromLocalDate(this.scope.today())
    const where = { resourceId, deletedAt: null }
    const current = await this.txHost.tx.openingSchedule.findFirst({
      where: { ...where, validFrom: { lte: today } },
      orderBy: { validFrom: 'desc' },
      include: WITH_HOURS,
    })
    const upcoming = await this.txHost.tx.openingSchedule.findMany({
      where: { ...where, validFrom: { gt: today } },
      orderBy: { validFrom: 'asc' },
      include: WITH_HOURS,
    })
    return {
      resourceId,
      current: current ? this.mapper.mapOpeningScheduleToDto(current) : null,
      upcoming: this.mapper.mapArrayOpeningScheduleToDto(upcoming),
    }
  }

  /** The scope's version for that date under a row lock, so two saves of the same version serialise. */
  private async lockVersion(resourceId: string | null, validFrom: string): Promise<OpeningScheduleWithHours | null> {
    const centreId = this.scope.centre().id
    const [locked] = await this.txHost.tx.$queryRaw<{ id: string }[]>`
      SELECT id::text AS id FROM catalogue_opening_schedule
      WHERE centre_id = ${centreId}::uuid AND resource_id IS NOT DISTINCT FROM ${resourceId}::uuid
        AND valid_from = ${validFrom}::date AND deleted_at IS NULL
      FOR UPDATE`
    if (!locked) return null
    return this.txHost.tx.openingSchedule.findUniqueOrThrow({
      where: { centreId_id: { centreId, id: locked.id } },
      include: WITH_HOURS,
    })
  }

  private async createVersion(dto: SaveOpeningScheduleDto): Promise<string> {
    const centreId = this.scope.centre().id
    const updatedBy = this.scope.updatedBy()
    try {
      const { id } = await this.txHost.tx.openingSchedule.create({
        data: {
          centreId,
          resourceId: dto.resourceId,
          validFrom: fromLocalDate(dto.validFrom),
          usesCentreHours: dto.usesCentreHours,
          updatedBy,
        },
        select: { id: true },
      })
      await this.txHost.tx.openingHours.createMany({
        data: this.mapper.createOpeningHoursFromDto(dto, { centreId, scheduleId: id, updatedBy }),
      })
      return id
    } catch (err: unknown) {
      // A concurrent save created the same version first (the partial uniques per scope and date).
      if (uniqueViolationFields(err) !== null) {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCodeEnum.CONFLICT,
          'This schedule version was saved concurrently; reload and try again.',
        )
      }
      throw err
    }
  }

  private async replaceVersion(scheduleId: string, dto: SaveOpeningScheduleDto): Promise<void> {
    const centreId = this.scope.centre().id
    const updatedBy = this.scope.updatedBy()
    await this.txHost.tx.openingHours.deleteMany({ where: { centreId, scheduleId } })
    await this.txHost.tx.openingHours.createMany({
      data: this.mapper.createOpeningHoursFromDto(dto, { centreId, scheduleId, updatedBy }),
    })
    await this.txHost.tx.openingSchedule.update({
      where: { centreId_id: { centreId, id: scheduleId }, deletedAt: null },
      data: { usesCentreHours: dto.usesCentreHours, updatedBy },
    })
  }

  /** Ranges open before they close; a centre never defers to itself; a deferring resource version has no ranges. */
  private checkDays(dto: SaveOpeningScheduleDto): void {
    if (dto.days.some((day) => day.ranges.some((range) => range.opensMinute >= range.closesMinute))) {
      throw invalidHours('Every range must open before it closes.')
    }
    if (dto.usesCentreHours && dto.resourceId === null) {
      throw invalidHours("The centre's own hours cannot follow the centre's hours.")
    }
    if (dto.usesCentreHours && dto.days.some((day) => day.ranges.length > 0)) {
      throw invalidHours("A version that follows the centre's hours has no ranges of its own.")
    }
  }
}
