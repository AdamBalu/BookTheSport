import { Inject, Injectable } from '@nestjs/common'

import { BookingOrigin, BookingStatus, DuePartPurpose, FeeKind, OrderLineKind, Prisma } from '../../../generated/prisma'
import { addDays, instantAt, localPartsOf, todayIn } from '../../catalogue/availability/local-time'
import { roundHalfUp } from '../../pricing/engine/money'
import { TOTAL_LINE_KINDS } from '../../sales/orders/orders.service'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { effectiveStatus, isEnded, payableMinorOf } from '../bookings/booking-status'
import { lateCancelRule, limitApplies, strikesByProfile, strikesOf, strikesSince } from '../bookings/strikes'
import { topUpRuleOf, topUpStandingOf } from '../bookings/top-up-rule'
import {
  CustomerBookingRow,
  CustomerBookingScope,
  CustomerBookingSummary,
  CustomerCardBookings,
  CustomerDebtItem,
  CustomerLimit,
  CustomerPaymentState,
  CustomerTopUpRule,
} from './customer-bookings.types'

export type {
  CustomerBookingRow,
  CustomerBookingScope,
  CustomerBookingSummary,
  CustomerCardBookings,
  CustomerDebtItem,
  CustomerDebtKind,
  CustomerLimit,
  CustomerPaymentState,
  CustomerTopUpRule,
} from './customer-bookings.types'

/** The card shows today's and the next upcoming bookings, at most this many (customers design §2.3). */
const CARD_UPCOMING_MAX = 5

const DAY_MINUTES = 24 * 60
const MINUTE_MS = 60_000
const BP = 10_000

/** The statuses of a booking that still takes place (customer-booking design §2.1 "upcoming", with `endsAt > now`). */
const TAKING_PLACE: readonly BookingStatus[] = [
  BookingStatus.confirmed_unpaid,
  BookingStatus.confirmed_paid,
  BookingStatus.checked_in,
]
/** Never confirmed: a hold, live or run out. Everything else counts as a booking the customer had. */
const NEVER_CONFIRMED: readonly BookingStatus[] = [BookingStatus.held, BookingStatus.expired]
const FEE_LINE_KINDS: readonly OrderLineKind[] = [OrderLineKind.cancellation_fee, OrderLineKind.no_show_fee]

const latestOf = (a: Date | null, b: Date | null): Date | null => (a === null || (b !== null && b > a) ? b : a)

const upcomingWhere = (now: Date): Prisma.BookingWhereInput => ({
  status: { in: [...TAKING_PLACE] },
  origin: { not: BookingOrigin.imported_history },
  endsAt: { gt: now },
})
/** Past: every booking ever confirmed that is not upcoming (played, cancelled, no-show, imported history). */
const pastWhere = (now: Date): Prisma.BookingWhereInput => ({
  status: { notIn: [...NEVER_CONFIRMED] },
  NOT: upcomingWhere(now),
})

const ROW_SELECT = {
  id: true,
  startsAt: true,
  endsAt: true,
  status: true,
  holdExpiresAt: true,
  origin: true,
  payLater: true,
  activity: { select: { name: true } },
  resource: { select: { name: true } },
  orderLines: { select: { kind: true, amountMinor: true } },
} satisfies Prisma.BookingSelect

type RowModel = Prisma.BookingGetPayload<{ select: typeof ROW_SELECT }>

const DEBT_BOOKING_SELECT = {
  id: true,
  startsAt: true,
  payLater: true,
  activity: { select: { name: true } },
  resource: { select: { name: true } },
  // The booking's total: every revision's price lines and their reversals (reception-calendar design §7.2).
  orderLines: { where: { kind: { in: [...TOTAL_LINE_KINDS] } }, select: { amountMinor: true } },
  cancellationPolicy: { select: { tiers: { select: { feeKind: true, feeValue: true, noShow: true } } } },
} satisfies Prisma.BookingSelect

const DUE_PART_SELECT = {
  id: true,
  orderId: true,
  purpose: true,
  amountMinor: true,
  dueAt: true,
  order: {
    select: {
      dueParts: { where: { purpose: DuePartPurpose.fee }, select: { id: true }, orderBy: { seq: 'asc' } },
      lines: {
        where: { OR: [{ kind: { in: [...FEE_LINE_KINDS] } }, { kind: OrderLineKind.imported, bookingId: null }] },
        select: { kind: true, bookingId: true, amountMinor: true, label: true },
        orderBy: { id: 'asc' },
      },
      bookings: { select: DEBT_BOOKING_SELECT },
    },
  },
} satisfies Prisma.OrderDuePartSelect

type DuePartModel = Prisma.OrderDuePartGetPayload<{ select: typeof DUE_PART_SELECT }>
type DebtBookingModel = DuePartModel['order']['bookings'][number]

const sum = (lines: readonly { amountMinor: number }[]): number => lines.reduce((total, l) => total + l.amountMinor, 0)

/**
 * The customer's bookings as the staff desk reads them (customers design §2.3, §7.2): owned by booking, which owns the
 * definitions it restates (upcoming, ever confirmed, the strikes of `BookingEligibilityService`). Every money figure
 * comes from `SETTLEMENT`; it never decides itself what is paid or owed. Reads only, in the caller's transaction.
 */
@Injectable()
export class CustomerBookingsReader {
  constructor(
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly centres: CentreContextStore,
  ) {}

  /** The card: upcoming (today first, ≤ 5), the history count, the unpaid items, the strikes and the BKG-7 rule. */
  async card(tx: TenantTx, profileId: string, now: Date): Promise<CustomerCardBookings> {
    const centre = this.centre()
    const rows = await tx.booking.findMany({
      where: { bookerProfileId: profileId, ...upcomingWhere(now) },
      select: ROW_SELECT,
      orderBy: [{ startsAt: 'asc' }, { resource: { sortOrder: 'asc' } }, { id: 'asc' }],
      take: CARD_UPCOMING_MAX,
    })
    const historyCount = await tx.booking.count({
      where: { bookerProfileId: profileId, status: { notIn: [...NEVER_CONFIRMED] } },
    })
    return {
      upcoming: await this.toRows(tx, rows, centre.timezone, now),
      historyCount,
      debt: {
        owedMinor: await this.settlement.owedPastDue(tx, profileId, now),
        items: await this.debtItems(tx, profileId, centre.timezone, now),
      },
      limit: await this.limit(tx, profileId, centre, now),
      topUpRule: await this.topUpRule(tx, profileId, centre, now),
    }
  }

  /** The history dialog: upcoming by start ascending, past by start descending (ADR-0022 page). */
  async page(
    tx: TenantTx,
    profileId: string,
    scope: CustomerBookingScope,
    page: { pageSize: number; pageNumber: number },
    now: Date,
  ): Promise<{ data: CustomerBookingRow[]; total: number }> {
    const where = { bookerProfileId: profileId, ...(scope === 'upcoming' ? upcomingWhere(now) : pastWhere(now)) }
    const direction = scope === 'upcoming' ? 'asc' : 'desc'
    const rows = await tx.booking.findMany({
      where,
      select: ROW_SELECT,
      orderBy: [{ startsAt: direction }, { resource: { sortOrder: 'asc' } }, { id: direction }],
      take: page.pageSize,
      skip: page.pageNumber * page.pageSize,
    })
    const total = await tx.booking.count({ where })
    return { data: await this.toRows(tx, rows, this.centre().timezone, now), total }
  }

  /** The BKG-7 rule, the strikes and whether the customer is limited now (the desk's lift answers it). */
  limitOf(tx: TenantTx, profileId: string, now: Date): Promise<CustomerLimit> {
    return this.limit(tx, profileId, this.centre(), now)
  }

  /** Bookings ever confirmed per profile (a duplicate's or a list row's `bookingCount`); every id is a key. */
  async historyCounts(tx: TenantTx, profileIds: readonly string[]): Promise<Map<string, number>> {
    const counts = new Map<string, number>(profileIds.map((id) => [id, 0]))
    if (profileIds.length === 0) return counts
    const groups = await tx.booking.groupBy({
      by: ['bookerProfileId'],
      where: { bookerProfileId: { in: [...profileIds] }, status: { notIn: [...NEVER_CONFIRMED] } },
      _count: { _all: true },
      orderBy: { bookerProfileId: 'asc' },
    })
    for (const group of groups) counts.set(group.bookerProfileId, group._count._all)
    return counts
  }

  /**
   * Search hits and list rows (≤ 100 ids, customers design §7.2): the next booking until the end of tomorrow, the last
   * visit, the booking count, the debt, the credit and the BKG-7 standing, in a fixed number of reads; every id is a key.
   */
  async summaries(
    tx: TenantTx,
    profileIds: readonly string[],
    now: Date,
  ): Promise<Map<string, CustomerBookingSummary>> {
    const ids = [...profileIds]
    const summaries = new Map<string, CustomerBookingSummary>()
    if (ids.length === 0) return summaries
    const centre = this.centre()
    const untilEndOfTomorrow = instantAt(addDays(todayIn(centre.timezone, now), 2), 0, centre.timezone)
    const next = await tx.booking.findMany({
      where: { bookerProfileId: { in: ids }, ...upcomingWhere(now), startsAt: { lt: untilEndOfTomorrow } },
      select: {
        bookerProfileId: true,
        startsAt: true,
        activity: { select: { name: true } },
        resource: { select: { name: true } },
      },
      orderBy: [{ startsAt: 'asc' }, { resource: { sortOrder: 'asc' } }, { id: 'asc' }],
    })
    const visits = await tx.booking.groupBy({
      by: ['bookerProfileId'],
      where: {
        bookerProfileId: { in: ids },
        startsAt: { lt: now },
        deletedAt: null,
        status: { notIn: [BookingStatus.cancelled, BookingStatus.expired] },
        NOT: { status: BookingStatus.held, holdExpiresAt: { lte: now } },
      },
      _max: { startsAt: true },
      orderBy: { bookerProfileId: 'asc' },
    })
    // The source's last visit (data migration): a profile it brought in shows the later of that and its bookings'.
    const imported = await tx.customerProfile.findMany({
      where: { id: { in: ids }, importedLastVisitAt: { not: null } },
      select: { id: true, importedLastVisitAt: true },
    })
    const counts = await this.historyCounts(tx, ids)
    const limited = await this.limitedOf(tx, ids, centre, now)
    const owed = await this.settlement.owedPastDueOf(tx, ids, now)
    const credit = await this.settlement.creditBalancesOf(tx, ids)
    const lastVisit = new Map(visits.map((visit) => [visit.bookerProfileId, visit._max.startsAt]))
    const importedVisit = new Map(imported.map((profile) => [profile.id, profile.importedLastVisitAt]))
    for (const id of ids) {
      const first = next.find((booking) => booking.bookerProfileId === id)
      const start = first === undefined ? null : localPartsOf(first.startsAt, centre.timezone)
      const visitedAt = latestOf(lastVisit.get(id) ?? null, importedVisit.get(id) ?? null)
      summaries.set(id, {
        nextBooking:
          first === undefined || start === null
            ? null
            : {
                date: start.date,
                startMinute: start.minute,
                activityName: first.activity.name,
                resourceName: first.resource.name,
              },
        lastVisitDate: visitedAt === null ? null : localPartsOf(visitedAt, centre.timezone).date,
        bookingCount: counts.get(id) ?? 0,
        owedMinor: owed.get(id) ?? 0,
        limited: limited.has(id),
        creditMinor: credit.get(id) ?? 0,
      })
    }
    return summaries
  }

  private async toRows(
    tx: TenantTx,
    rows: readonly RowModel[],
    timezone: string,
    now: Date,
  ): Promise<CustomerBookingRow[]> {
    const settled = await this.settlement.settledByBooking(
      tx,
      rows.map((row) => row.id),
    )
    const endedOutstanding = await this.settlement.outstandingByBooking(
      tx,
      rows.filter((row) => isEnded(row, now)).map((row) => row.id),
    )
    return rows.map((row) => {
      const totalMinor = sum(row.orderLines.filter((line) => TOTAL_LINE_KINDS.includes(line.kind)))
      const payableMinor = payableMinorOf(row, totalMinor)
      const settledMinor = Math.min(settled.get(row.id) ?? 0, payableMinor)
      const fees = row.orderLines.filter((line) => FEE_LINE_KINDS.includes(line.kind))
      const state: CustomerPaymentState =
        settledMinor >= payableMinor ? 'paid' : settledMinor > 0 ? 'partly_paid' : 'unpaid'
      const start = localPartsOf(row.startsAt, timezone)
      const end = localPartsOf(row.endsAt, timezone)
      return {
        id: row.id,
        date: start.date,
        startMinute: start.minute,
        endMinute: end.date === start.date ? end.minute : end.minute + DAY_MINUTES,
        minutes: Math.round((row.endsAt.getTime() - row.startsAt.getTime()) / MINUTE_MS),
        activityName: row.activity.name,
        resourceName: row.resource.name,
        status: effectiveStatus(row, now),
        payment: {
          state,
          payLater: row.payLater,
          outstandingMinor: endedOutstanding.get(row.id) ?? payableMinor - settledMinor,
        },
        feeMinor: fees.length === 0 ? null : sum(fees),
      }
    })
  }

  /** `SETTLEMENT.outstandingPastDue` with each part's fee line, if any, and booking, oldest due first. */
  private async debtItems(tx: TenantTx, profileId: string, timezone: string, now: Date): Promise<CustomerDebtItem[]> {
    const outstanding = await this.settlement.outstandingPastDue(tx, profileId, now)
    if (outstanding.length === 0) return []
    const parts = await tx.orderDuePart.findMany({
      where: { id: { in: outstanding.map((part) => part.duePartId) } },
      select: DUE_PART_SELECT,
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
    })
    const outstandingOf = new Map(outstanding.map((part) => [part.duePartId, part]))
    return parts.map((part) => {
      const owed = outstandingOf.get(part.id)
      const { kind, bookingId, line } = this.originOf(part, owed?.bookingId ?? null)
      const booking = part.order.bookings.find((b) => b.id === bookingId) ?? null
      const start = booking === null ? null : localPartsOf(booking.startsAt, timezone)
      return {
        orderId: part.orderId,
        bookingId,
        kind,
        amountMinor: part.amountMinor,
        outstandingMinor: owed?.outstandingMinor ?? 0,
        dueAt: part.dueAt,
        booking:
          booking === null || start === null
            ? null
            : {
                date: start.date,
                startMinute: start.minute,
                activityName: booking.activity.name,
                resourceName: booking.resource.name,
                payLater: booking.payLater,
              },
        feeRateBp: booking === null || line === null ? null : this.feeRateOf(booking, line),
        label: line?.label ?? null,
      }
    })
  }

  /**
   * What a due part is for. A fee part has no line reference (ERD Choice 45): the n-th fee part of an order is its n-th
   * fee line (both are written together, one per fee), else its last. A charge is the booking the ledger says owes it
   * (`owingBookingId`), else the order's only booking.
   */
  private originOf(
    part: DuePartModel,
    owingBookingId: string | null,
  ): {
    kind: CustomerDebtItem['kind']
    bookingId: string | null
    line: DuePartModel['order']['lines'][number] | null
  } {
    if (part.purpose === DuePartPurpose.charge) {
      const [only, ...others] = part.order.bookings
      const onlyId = only !== undefined && others.length === 0 ? only.id : null
      // An imported debt naming no booking: its order holds that one line, and the source's label is all it can say.
      const line = part.order.lines.find((l) => l.kind === OrderLineKind.imported) ?? null
      return { kind: 'charge', bookingId: owingBookingId ?? onlyId, line }
    }
    const index = part.order.dueParts.findIndex((p) => p.id === part.id)
    const feeLines = part.order.lines.filter((l) => l.kind !== OrderLineKind.imported)
    const line = feeLines[index] ?? feeLines.at(-1) ?? null
    return {
      kind: line?.kind === OrderLineKind.no_show_fee ? 'no_show_fee' : 'cancellation_fee',
      bookingId: line?.bookingId ?? null,
      line,
    }
  }

  /** The policy's percent tier (no-show or cancellation) whose fee on the booking's price is the fee line's amount. */
  private feeRateOf(booking: DebtBookingModel, line: { kind: OrderLineKind; amountMinor: number }): number | null {
    const base = sum(booking.orderLines)
    if (base === 0) return null
    const noShow = line.kind === OrderLineKind.no_show_fee
    const tier = booking.cancellationPolicy.tiers.find(
      (t) =>
        t.noShow === noShow && t.feeKind === FeeKind.percent && roundHalfUp(base * t.feeValue, BP) === line.amountMinor,
    )
    return tier?.feeValue ?? null
  }

  /** Plan §1: the desk books anyway; the card says whether the rule would ask this customer online. */
  private async topUpRule(
    tx: TenantTx,
    profileId: string,
    centre: ResolvedCentre,
    now: Date,
  ): Promise<CustomerTopUpRule | null> {
    const rule = await topUpRuleOf(tx, centre.id, centre.modules)
    if (rule === null) return null
    const standing = await topUpStandingOf(tx, this.settlement, rule, profileId, now)
    return {
      mode: rule.mode,
      requiredMinor: rule.amountMinor,
      currentMinor: standing?.currentMinor ?? null,
      missingMinor: standing?.missingMinor ?? 0,
    }
  }

  private async limit(tx: TenantTx, profileId: string, centre: ResolvedCentre, now: Date): Promise<CustomerLimit> {
    const rule = await lateCancelRule(tx, centre.id)
    const profile = await tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { bookingLimitLiftedAt: true },
    })
    const liftedAt = profile.bookingLimitLiftedAt
    const count = await strikesOf(tx, profileId, strikesSince(rule, liftedAt, centre.timezone, now))
    const limited =
      rule.count > 0 &&
      count.strikes >= rule.count &&
      limitApplies(rule, count.strikes, await this.settlement.creditAvailable(tx, profileId, now))
    return {
      enabled: rule.count > 0,
      count: rule.count,
      periodDays: rule.periodDays,
      depositMinor: rule.depositMinor,
      ...count,
      limited,
      liftedAt,
    }
  }

  /** The profiles limited online now (BKG-7), by the rule `limit` applies to one profile. */
  private async limitedOf(
    tx: TenantTx,
    profileIds: readonly string[],
    centre: ResolvedCentre,
    now: Date,
  ): Promise<Set<string>> {
    const rule = await lateCancelRule(tx, centre.id)
    if (rule.count === 0) return new Set()
    const profiles = await tx.customerProfile.findMany({
      where: { id: { in: [...profileIds] } },
      select: { id: true, bookingLimitLiftedAt: true },
    })
    const strikes = await strikesByProfile(
      tx,
      new Map(profiles.map((p) => [p.id, strikesSince(rule, p.bookingLimitLiftedAt, centre.timezone, now)])),
    )
    const limited = new Set<string>()
    for (const [id, count] of strikes) {
      if (count >= rule.count && limitApplies(rule, count, await this.settlement.creditAvailable(tx, id, now)))
        limited.add(id)
    }
    return limited
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('The customer bookings reader needs a resolved centre (CentreScope required).')
    return centre
  }
}
