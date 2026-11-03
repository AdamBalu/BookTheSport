import { Injectable, StreamableFile } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma, Tender } from '../../../generated/prisma'
import { addDays, instantAt, localPartsOf } from '../../catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { STAFF_NAME_SELECT } from '../refunds/refund.mapper'
import { DailyCsvRow, toDailyCsv } from './daily-csv'
import { DailyPaymentsDto, DailyPaymentsExportReqDto, DailyPaymentsQuery, DailyRowDto } from './daily-payments.dto'
import { DailyRowKindEnum } from './daily-payments.enum'
import {
  COUNTED_TENDERS,
  DAILY_CUSTOMER_SELECT,
  DAILY_PAYMENT_SELECT,
  DAILY_REFUND_SELECT,
  DailyGroup,
  DailyLabels,
  DailyPaymentsMapper,
  DailyRowExtra,
} from './daily-payments.mapper'

const CSV_TYPE = 'text/csv; charset=utf-8'
const MINUTES_PER_HOUR = 60

/** One centre-local day as instants, and the optional staff filter. */
interface DayScope {
  from: Date
  to: Date
  staffMemberId: string | null
}

interface RawRow {
  kind: DailyRowKindEnum
  id: string
  at: Date
}

interface RawGroup {
  kind: DailyRowKindEnum
  tender: Tender
  staff_member_id: string | null
  test_mode: boolean
  count: bigint
  sum_minor: bigint
}

const toSafeNumber = (value: bigint): number => {
  const number = Number(value)
  if (!Number.isSafeInteger(number)) throw new Error(`The daily figure ${value.toString()} is not a safe integer.`)
  return number
}

const clock = (at: Date, timezone: string): string => {
  const { minute } = localPartsOf(at, timezone)
  const hours = Math.floor(minute / MINUTES_PER_HOUR)
  return `${String(hours).padStart(2, '0')}:${String(minute % MINUTES_PER_HOUR).padStart(2, '0')}`
}

/**
 * PAY-5 (payments design §2.14): a query over `Payment` and `Refund`, never stored; writes nothing. A fixed number of
 * reads whatever the day holds: one group-by that every figure folds from, the page, its rows and one read per label
 * type. A refund to credit is in no row and no sum; a draw on credit or a voucher is, on its own method and outside the
 * drawer and "online".
 */
@Injectable()
export class DailyPaymentsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly centres: CentreContextStore,
    private readonly mapper: DailyPaymentsMapper,
  ) {}

  /** `GET /reception/payments/daily`: one snapshot, so `total` and the figures match the page. */
  @Transactional()
  async get(query: DailyPaymentsQuery): Promise<DailyPaymentsDto> {
    const tx = this.txHost.tx
    const centre = this.centre()
    const scope = this.scopeOf(query, centre)
    const groups = await this.groups(tx, scope)
    const total = groups.reduce((sum, group) => sum + group.count, 0)
    const names = await this.staffNames(tx, centre)
    const data = await this.rows(tx, scope, query.pageSize, query.pageNumber * query.pageSize, names)
    return {
      date: query.date,
      currency: centre.currency,
      rows: {
        data,
        pageSize: query.pageSize,
        pageNumber: query.pageNumber,
        pageCount: Math.ceil(total / query.pageSize),
        total,
      },
      byMethod: this.mapper.toByMethod(groups),
      byStaff: this.mapper.toByStaff(groups, names),
      staffOptions: this.mapper.toStaffOptions(names),
      drawer: this.mapper.toDrawer(groups),
    }
  }

  /**
   * `POST /reception/payments/daily/export`. Test rows stay out: the columns have no mark for one, and a file goes on
   * to where a test sum would read as money.
   */
  @Transactional()
  async export(body: DailyPaymentsExportReqDto): Promise<StreamableFile> {
    const tx = this.txHost.tx
    const centre = this.centre()
    const scope = this.scopeOf(body, centre)
    const total = (await this.groups(tx, scope)).reduce((sum, group) => sum + group.count, 0)
    const names = await this.staffNames(tx, centre)
    const rows = (await this.rows(tx, scope, total, 0, names)).filter((row) => !row.testMode)
    const { defaultLanguage } = await tx.centre.findUniqueOrThrow({
      where: { id: centre.id },
      select: { defaultLanguage: true },
    })
    const file = rows.map((row): DailyCsvRow => ({
      time: clock(row.at, centre.timezone),
      kind: row.kind,
      item: row.item,
      method: row.method,
      staffName: row.staffName,
      amountMinor: row.amountMinor,
      documentNumber: row.documentNumber,
    }))
    return new StreamableFile(Buffer.from(toDailyCsv(file, defaultLanguage), 'utf8'), {
      type: CSV_TYPE,
      disposition: `attachment; filename="payments-${body.date}.csv"`,
    })
  }

  /** A local day is as long as it is, 23 h or 25 h on a DST change. */
  private scopeOf(query: { date: string; staffMemberId?: string }, centre: ResolvedCentre): DayScope {
    return {
      from: instantAt(query.date, 0, centre.timezone),
      to: instantAt(addDays(query.date, 1), 0, centre.timezone),
      staffMemberId: query.staffMemberId ?? null,
    }
  }

  private paymentWhere({ from, to, staffMemberId }: DayScope): Prisma.Sql {
    return Prisma.sql`p.centre_id = app_current_centre_id()
      AND p.status = 'paid'
      AND p.paid_at >= ${from.toISOString()}::timestamptz AND p.paid_at < ${to.toISOString()}::timestamptz
      AND p.tender::text = ANY(${[...COUNTED_TENDERS]}::text[])
      AND (${staffMemberId}::uuid IS NULL OR p.recorded_by_staff_id = ${staffMemberId}::uuid)`
  }

  /** `accepted` only: a refund still under way moved nothing, and one that later failed drops out. */
  private refundWhere({ from, to, staffMemberId }: DayScope): Prisma.Sql {
    return Prisma.sql`r.centre_id = app_current_centre_id()
      AND r.status = 'accepted'
      AND r.accepted_at >= ${from.toISOString()}::timestamptz AND r.accepted_at < ${to.toISOString()}::timestamptz
      AND r.tender::text = ANY(${[...COUNTED_TENDERS]}::text[])
      AND (${staffMemberId}::uuid IS NULL OR r.staff_id = ${staffMemberId}::uuid)`
  }

  private async groups(tx: TenantTx, scope: DayScope): Promise<DailyGroup[]> {
    const rows = await tx.$queryRaw<RawGroup[]>`
      SELECT 'payment' AS kind, p.tender::text AS tender, p.recorded_by_staff_id AS staff_member_id,
        p.test_mode, count(*) AS count, COALESCE(sum(p.amount_minor), 0)::bigint AS sum_minor
      FROM payment p
      WHERE ${this.paymentWhere(scope)}
      GROUP BY p.tender, p.recorded_by_staff_id, p.test_mode
      UNION ALL
      SELECT 'refund', r.tender::text, r.staff_id,
        COALESCE(p.test_mode, false), count(*), COALESCE(sum(r.amount_minor + r.rounding_minor), 0)::bigint
      FROM payment_refund r
      LEFT JOIN payment p ON p.centre_id = r.centre_id AND p.id = r.payment_id
      WHERE ${this.refundWhere(scope)}
      GROUP BY r.tender, r.staff_id, COALESCE(p.test_mode, false)`
    return rows.map((row) => ({
      kind: row.kind,
      tender: row.tender,
      staffMemberId: row.staff_member_id,
      testMode: row.test_mode,
      count: toSafeNumber(row.count),
      sumMinor: toSafeNumber(row.sum_minor),
    }))
  }

  /** Newest first. The order is total, so a page boundary neither repeats nor loses a row. */
  private async staffNames(tx: TenantTx, centre: ResolvedCentre): Promise<Map<string, string | null>> {
    return this.mapper.toStaffNames(
      await tx.staffMember.findMany({
        where: { centreId: centre.id, activatedAt: { not: null } },
        select: { id: true, ...STAFF_NAME_SELECT },
      }),
    )
  }

  private async rows(
    tx: TenantTx,
    scope: DayScope,
    limit: number,
    offset: number,
    staffNames: ReadonlyMap<string, string | null>,
  ): Promise<DailyRowDto[]> {
    const branch = limit + offset
    const page = await tx.$queryRaw<RawRow[]>`
      SELECT kind, id, at FROM (
        (SELECT 'payment' AS kind, p.id, p.paid_at AS at FROM payment p WHERE ${this.paymentWhere(scope)}
         ORDER BY p.paid_at DESC, p.id DESC LIMIT ${branch})
        UNION ALL
        (SELECT 'refund', r.id, r.accepted_at FROM payment_refund r WHERE ${this.refundWhere(scope)}
         ORDER BY r.accepted_at DESC, r.id DESC LIMIT ${branch})
      ) AS day
      ORDER BY at DESC, kind, id DESC
      LIMIT ${limit} OFFSET ${offset}`
    const idsOf = (kind: DailyRowKindEnum) => page.filter((row) => row.kind === kind).map((row) => row.id)
    const payments = await tx.payment.findMany({
      where: { id: { in: idsOf(DailyRowKindEnum.PAYMENT) } },
      select: DAILY_PAYMENT_SELECT,
    })
    const refunds = await tx.refund.findMany({
      where: { id: { in: idsOf(DailyRowKindEnum.REFUND) } },
      select: DAILY_REFUND_SELECT,
    })
    const customers = await tx.customerProfile.findMany({
      where: {
        id: { in: [...payments.map((p) => p.customerProfileId), ...refunds.map((r) => r.order.customerProfileId)] },
      },
      select: DAILY_CUSTOMER_SELECT,
    })
    const extra: DailyRowExtra = {
      staffNames,
      customers: new Map(customers.map((customer) => [customer.id, customer])),
      labels: await this.labels(tx, [
        ...payments.flatMap((payment) => payment.parts),
        ...refunds.map((refund) => ({ orderId: refund.orderId, bookingId: refund.bookingId })),
      ]),
    }
    const paymentOf = new Map(payments.map((payment) => [payment.id, payment]))
    const refundOf = new Map(refunds.map((refund) => [refund.id, refund]))
    return page.flatMap((row): DailyRowDto[] => {
      const payment = paymentOf.get(row.id)
      if (payment) return [this.mapper.mapPaymentToRow(payment, row.at, extra)]
      const refund = refundOf.get(row.id)
      return refund ? [this.mapper.mapRefundToRow(refund, row.at, extra)] : []
    })
  }

  /** One read per label type: the courts of the bookings, the lines of the orders with no booking to name them. */
  private async labels(
    tx: TenantTx,
    parts: readonly { orderId: string; bookingId: string | null }[],
  ): Promise<DailyLabels> {
    const bookingIds = parts.flatMap((part) => (part.bookingId === null ? [] : [part.bookingId]))
    const orderIds = parts.flatMap((part) => (part.bookingId === null ? [part.orderId] : []))
    const bookings = await tx.booking.findMany({
      where: { id: { in: [...new Set(bookingIds)] } },
      select: { id: true, resource: { select: { name: true } } },
    })
    const lines = await tx.orderLine.findMany({
      where: { orderId: { in: [...new Set(orderIds)] } },
      select: { orderId: true, kind: true, label: true },
      orderBy: { id: 'asc' },
    })
    const linesOf = new Map<string, { kind: (typeof lines)[number]['kind']; label: string | null }[]>()
    for (const { orderId, kind, label } of lines)
      linesOf.set(orderId, [...(linesOf.get(orderId) ?? []), { kind, label }])
    return { resourceOf: new Map(bookings.map((booking) => [booking.id, booking.resource.name])), linesOf }
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A daily payments route ran without a resolved centre.')
    return centre
  }
}
