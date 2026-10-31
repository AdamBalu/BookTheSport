import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { BookingOrigin, BookingStatus, Prisma } from '../../../generated/prisma'
import { instantAt, todayIn } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { ARRIVAL_SELECT, ArrivalsMapper } from './arrivals.mapper'
import { ArrivalsDto, ArrivalsQuery } from './check-in.dto'
import { activeCheckInMode } from './check-in-lookup.service'
import { CheckInReasonsService, checkInSubjectOf } from './check-in-reasons.service'
import { CHECK_IN_OPENS_BEFORE_MINUTES } from './check-in-rules'

const MINUTE_MS = 60_000
/** The list at the desk, and a customer's today (check-in design §4.2). */
const ARRIVALS_MAX = 50
const CUSTOMER_ARRIVALS_MAX = 10
/** How far back an ended booking with unconfirmed cards stays on the desk's list (benefit-cards design §2.6). */
const UNRESOLVED_DAYS = 62
const DAY_MS = 86_400_000

const ARRIVAL_WHERE = {
  status: { in: [BookingStatus.confirmed_unpaid, BookingStatus.confirmed_paid, BookingStatus.checked_in] },
  origin: { not: BookingOrigin.imported_history },
  deletedAt: null,
} satisfies Prisma.BookingWhereInput

/**
 * The arrivals list (check-in design §5.2): who is due at the desk now, or one customer's bookings today. Names only,
 * as the calendar grid shows them, so it is not a logged personal-data view (architect's call 12).
 */
@Injectable()
export class ArrivalsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly centres: CentreContextStore,
    private readonly reasons: CheckInReasonsService,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly mapper: ArrivalsMapper,
  ) {}

  /** `GET /reception/check-ins/arrivals`: one snapshot. */
  @Transactional()
  async getAll(query: ArrivalsQuery): Promise<ArrivalsDto> {
    const now = new Date()
    const { timezone } = this.centre()
    const { where, take } =
      query.customerProfileId === undefined
        ? { where: dueNow(now), take: ARRIVALS_MAX }
        : {
            where: await customerToday(this.txHost.tx, query.customerProfileId, timezone, now),
            take: CUSTOMER_ARRIVALS_MAX,
          }
    return this.list(where, take, now)
  }

  /**
   * `GET /reception/check-ins/unresolved-cards` (benefit-cards design §2.6): ended bookings whose cards were never
   * confirmed, oldest first. Nothing resolves them but the desk's check-in or no-show, so the mark never fades away.
   */
  @Transactional()
  getUnresolvedCards(): Promise<ArrivalsDto> {
    const now = new Date()
    return this.list(
      {
        status: { in: [BookingStatus.confirmed_unpaid, BookingStatus.confirmed_paid] },
        endsAt: { gt: new Date(now.getTime() - UNRESOLVED_DAYS * DAY_MS), lte: now },
        benefitCardUse: { is: { cardsUsed: null } },
      },
      ARRIVALS_MAX,
      now,
    )
  }

  private async list(where: Prisma.BookingWhereInput, take: number, now: Date): Promise<ArrivalsDto> {
    const tx = this.txHost.tx
    const { timezone } = this.centre()
    const mode = await activeCheckInMode(tx)
    // The list is cut by start; the mapper orders by start, then name, which the database cannot do through the people.
    const rows = await tx.booking.findMany({
      where: { ...ARRIVAL_WHERE, ...where },
      select: ARRIVAL_SELECT,
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take,
    })
    const reasons = await this.reasons.evaluate(
      tx,
      rows.map((row) => checkInSubjectOf(row, timezone)),
      now,
    )
    const settled = await this.settlement.settledByBooking(
      tx,
      rows.map((row) => row.id),
    )
    return this.mapper.toDto(rows, { reasons, settled, mode, now, timezone })
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A check-in route ran without a resolved centre.')
    return centre
  }
}

/** Started or starting within the hour check-in is open before it, and not over. */
const dueNow = (now: Date): Prisma.BookingWhereInput => ({
  startsAt: { lte: new Date(now.getTime() + CHECK_IN_OPENS_BEFORE_MINUTES * MINUTE_MS) },
  endsAt: { gt: now },
})

/** The profile's bookings of the centre-local today; a merged id is 409, an unknown or foreign one 404 (XC-3). */
async function customerToday(
  tx: TenantTx,
  profileId: string,
  timezone: string,
  now: Date,
): Promise<Prisma.BookingWhereInput> {
  const { mergedIntoId } = await tx.customerProfile.findFirstOrThrow({
    where: { id: profileId, deletedAt: null },
    select: { mergedIntoId: true },
  })
  if (mergedIntoId !== null)
    throw new AppException(
      HttpStatus.CONFLICT,
      ErrorCodeEnum.CUSTOMER_MERGED,
      'This customer was merged into another profile.',
      [mergedIntoId],
    )
  const today = todayIn(timezone, now)
  return {
    bookerProfileId: profileId,
    startsAt: { gte: instantAt(today, 0, timezone), lt: instantAt(today, 1440, timezone) },
  }
}
