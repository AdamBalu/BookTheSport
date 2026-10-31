import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { BookingStatus, OrderLineKind } from '../../../generated/prisma'
import { addDays, instantAt, todayIn } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { BenefitReportDto, BenefitReportQuery } from './benefit-report.dto'
import { BenefitReportMapper, REPORT_USE_SELECT, VISIT_STATUSES } from './benefit-report.mapper'
import { toVisitsCsv, VisitRow } from './visits-csv'

const CSV_TYPE = 'text/csv; charset=utf-8'

/** What the report reads: everything that can still be a visit, a no-show or unresolved. */
const REPORTED_STATUSES: readonly BookingStatus[] = [
  ...VISIT_STATUSES,
  BookingStatus.no_show,
  BookingStatus.confirmed_unpaid,
  BookingStatus.confirmed_paid,
]

/**
 * A booking's whole price, as every reader sums it (customer-booking design §7.1): the sales module's
 * `TOTAL_LINE_KINDS`, which depcruise `benefit-cards-not-to-domain` keeps out of reach. The report's spec pins fees out
 * and reversals in.
 */
const TOTAL_LINES: readonly OrderLineKind[] = [
  OrderLineKind.court_time,
  OrderLineKind.surcharge,
  OrderLineKind.add_on,
  OrderLineKind.imported,
  OrderLineKind.discount,
  OrderLineKind.reversal,
]

/** A month's first instant and the next month's: the local date of play (design §2.7, ADR-0037). */
function monthBounds(month: string, timezone: string): { gte: Date; lt: Date } {
  const first = `${month}-01`
  // 32 days after any month's first day is always inside the next month.
  const next = `${addDays(first, 32).slice(0, 7)}-01`
  return { gte: instantAt(first, 0, timezone), lt: instantAt(next, 0, timezone) }
}

/** BEN-5 (design §2.7, §5.7): a query, never stored. Reads the benefit tables and the bookings; writes nothing. */
@Injectable()
export class BenefitReportService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly centres: CentreContextStore,
    private readonly mapper: BenefitReportMapper,
  ) {}

  /** `GET /benefit-report`: one snapshot. */
  @Transactional()
  get(query: BenefitReportQuery): Promise<BenefitReportDto> {
    return this.report(this.txHost.tx, query.month, new Date())
  }

  /** `GET /benefit-report/visits.csv`: one snapshot, headed in the centre's language. */
  @Transactional()
  async getVisitsCsv(query: BenefitReportQuery): Promise<StreamableFile> {
    const tx = this.txHost.tx
    this.assertNotFuture(query.month, new Date())
    const rows = await this.visits(tx, query.month)
    const { defaultLanguage } = await tx.centre.findUniqueOrThrow({
      where: { id: this.centre().id },
      select: { defaultLanguage: true },
    })
    return new StreamableFile(Buffer.from(toVisitsCsv(rows, defaultLanguage), 'utf8'), {
      type: CSV_TYPE,
      disposition: `attachment; filename="benefit-visits-${query.month}.csv"`,
    })
  }

  async report(tx: TenantTx, month: string, now: Date): Promise<BenefitReportDto> {
    this.assertNotFuture(month, now)
    const rows = await tx.benefitCardUse.findMany({
      where: {
        booking: {
          startsAt: monthBounds(month, this.centre().timezone),
          deletedAt: null,
          status: { in: [...REPORTED_STATUSES] },
        },
      },
      select: REPORT_USE_SELECT,
    })
    const confirmed = rows.flatMap((use) => (use.cardsUsed ? [use.booking.id] : []))
    return this.mapper.toDto(rows, { month, now, totals: await this.totalsOf(tx, confirmed) })
  }

  /** One row per visit: in the order of play, then the catalogue's order of courts. */
  async visits(tx: TenantTx, month: string): Promise<VisitRow[]> {
    const { timezone } = this.centre()
    const rows = await tx.benefitCardUse.findMany({
      where: {
        cardsUsed: { gt: 0 },
        booking: {
          startsAt: monthBounds(month, timezone),
          deletedAt: null,
          status: { in: [...VISIT_STATUSES] },
        },
      },
      select: REPORT_USE_SELECT,
      orderBy: [{ booking: { startsAt: 'asc' } }, { booking: { resource: { sortOrder: 'asc' } } }, { id: 'asc' }],
    })
    const totals = await this.totalsOf(
      tx,
      rows.map((use) => use.booking.id),
    )
    return this.mapper.toVisitRows(rows, { timezone, totals })
  }

  private async totalsOf(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string | null, number>> {
    if (bookingIds.length === 0) return new Map()
    const sums = await tx.orderLine.groupBy({
      by: ['bookingId'],
      where: { bookingId: { in: [...bookingIds] }, kind: { in: [...TOTAL_LINES] } },
      _sum: { amountMinor: true },
      orderBy: { bookingId: 'asc' },
    })
    return new Map(sums.map((sum) => [sum.bookingId, sum._sum.amountMinor ?? 0]))
  }

  private assertNotFuture(month: string, now: Date): void {
    if (month > todayIn(this.centre().timezone, now).slice(0, 7))
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.VALIDATION_FAILED,
        'The month must not be after the current one.',
      )
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A benefit report route ran without a resolved centre.')
    return centre
  }
}
