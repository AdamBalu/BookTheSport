import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { BillingDocumentKind, NumberSeries } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { ConfigScope } from '../../tenancy/config-scope'
import { TenantTx } from '../settlement/settlement.port'
import { localYearOf } from './default-number-series'
import { canCollide, formatNumber, isValidPattern, YEAR_TOKEN } from './number-pattern'

/** The first number of a year in a pattern with `{YYYY}` (payments design §2.10). */
const FIRST_NUMBER = 1

const invalidPattern = (message: string) =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.NUMBER_SERIES_INVALID, message)

const numberGoesDown = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.NUMBER_GOES_DOWN,
    'The next number of a series cannot go down, or a printed number would be issued twice.',
  )

/**
 * The centre's document numbers (payments design §2.10, ADM-4). A number is taken in the document's transaction, so a
 * rollback leaves no gap; the row stays locked until commit, so `next` is the last write of that transaction (§6).
 */
@Injectable()
export class NumberSeriesService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: ConfigScope,
    private readonly audit: AuditService,
  ) {}

  /** The series of the centre, in the order of the kinds. */
  getAll(): Promise<NumberSeries[]> {
    return this.txHost.tx.numberSeries.findMany({ orderBy: { kind: 'asc' } })
  }

  /**
   * Takes the next number of the centre the transaction runs in. With `{YYYY}` in the pattern, the first document of a
   * new centre-local year restarts the series. The restart's guard is rechecked after a concurrent one's lock is
   * released, so only one transaction restarts and parallel takes stay distinct. A document issued just before the turn
   * but numbered after another's restart prints the series' year: a number is never issued twice, and years only go up.
   *
   * A number a document of the centre already holds is skipped (review 2, finding 1): an imported stray keeps its number
   * without moving the series, and a later year's restart at 1 can reach one nobody could have raised past in advance. The
   * check is one lookup on the unique `(centre_id, number)` index per take, under the series' row lock taken by the first
   * increment, so parallel takes still queue on that row; it loops only on a hit.
   */
  async next(
    tx: TenantTx,
    kind: BillingDocumentKind,
    issuedAt: Date,
    timezone: string,
  ): Promise<{ seriesId: string; number: string }> {
    const year = localYearOf(issuedAt, timezone)
    await tx.numberSeries.updateMany({
      where: { kind, year: { lt: year }, pattern: { contains: YEAR_TOKEN } },
      data: { year, nextNumber: FIRST_NUMBER },
    })
    for (;;) {
      const [taken] = await tx.numberSeries.updateManyAndReturn({
        where: { kind },
        data: { nextNumber: { increment: 1 } },
        select: { id: true, centreId: true, pattern: true, year: true, nextNumber: true },
      })
      // `CompanyService.isComplete` gates every path that issues a numbered document.
      if (!taken) throw new Error(`The centre has no ${kind} number series.`)
      const number = formatNumber(taken.pattern, taken.year, taken.nextNumber - 1)
      const holder = await tx.billingDocument.findUnique({
        where: { centreId_number: { centreId: taken.centreId, number } },
        select: { id: true },
      })
      if (!holder) return { seriesId: taken.id, number }
    }
  }

  /** Autosave of one cell. A series can continue an old system's last number (XC-27), but never goes down. */
  async patch(kind: BillingDocumentKind, changes: { pattern?: string; nextNumber?: number }): Promise<NumberSeries> {
    await this.scope.lock()
    const all = await this.getAll()
    const series = all.find((row) => row.kind === kind)
    if (!series) throw new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'The series was not found.')
    if (changes.pattern !== undefined) {
      assertPattern(
        changes.pattern,
        all.filter((row) => row.kind !== kind),
      )
    }
    if (changes.nextNumber !== undefined && changes.nextNumber < series.nextNumber) throw numberGoesDown()
    // A document may have taken a number since the read above: the guard answers the same 409, never the trigger's error.
    const [updated] = await this.txHost.tx.numberSeries.updateManyAndReturn({
      where: { kind, ...(changes.nextNumber === undefined ? {} : { nextNumber: { lte: changes.nextNumber } }) },
      data: {
        ...(changes.pattern === undefined ? {} : { pattern: changes.pattern }),
        ...(changes.nextNumber === undefined ? {} : { nextNumber: changes.nextNumber }),
        updatedBy: this.scope.updatedBy(),
      },
    })
    if (!updated) throw numberGoesDown()
    await this.audit.record(this.txHost.tx, {
      entityType: 'NumberSeries',
      entityId: series.id,
      oldValues: { pattern: series.pattern, nextNumber: series.nextNumber },
      newValues: { pattern: updated.pattern, nextNumber: updated.nextNumber },
    })
    return updated
  }
}

/** `billing_document` is unique on the number, so two series that can print the same one would fail a later payment. */
function assertPattern(pattern: string, others: readonly NumberSeries[]): void {
  if (!isValidPattern(pattern)) {
    throw invalidPattern(
      'A pattern needs one {N…}, at most one {YYYY}, at most 32 characters, and only letters, digits and - _ . /.',
    )
  }
  if (others.some((other) => canCollide(other.pattern, pattern))) {
    throw invalidPattern('Another series of this centre already prints numbers of this pattern.')
  }
}
