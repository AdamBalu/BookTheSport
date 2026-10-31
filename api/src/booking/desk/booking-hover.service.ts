import { Inject, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { DataAccessKind } from '../../../generated/prisma'
import { PersonalDataAccessService } from '../../audit/personal-data-access.service'
import { BenefitCardUsesService } from '../../benefit-cards/uses/benefit-card-uses.service'
import { localPartsOf } from '../../catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { ProductsTenders } from '../../products/tenders/products-tenders.service'
import { SETTLEMENT, Settlement } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { isEnded } from '../bookings/booking-status'
import { validMembershipsOn } from '../bookings/pay-later'
import { CustomerBookingsReader } from '../customer-summary/customer-bookings.reader'
import { BookingHoverDto } from './booking-hover.dto'
import {
  BookingHoverMapper,
  HOVER_BOOKING_SELECT,
  HOVER_MEMBERSHIP_SELECT,
  HOVER_NOTE_SELECT,
  HoverBookingRow,
} from './booking-hover.mapper'

/** The hover card shows the newest notes only; `noteCount` says how many there are (design §4.2). */
const HOVER_NOTES_MAX = 2

/**
 * The hover card (reception-calendar design §8.3, CAL-2): the booker, the groups valid on the booking's date, the
 * booking's money, the debt, the online standing and the newest notes. A logged personal-data view (XC-16,
 * `hover_view`): the single read is the logged one, asked for by the card a person sees. `summaries` fills the web's cache
 * while the page is idle and logs nothing, because nobody has seen it yet; the card's own read then logs the view.
 */
@Injectable()
export class BookingHoverService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly centres: CentreContextStore,
    private readonly customerBookings: CustomerBookingsReader,
    private readonly dataAccess: PersonalDataAccessService,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly benefitCards: BenefitCardUsesService,
    private readonly products: ProductsTenders,
    private readonly mapper: BookingHoverMapper,
  ) {}

  /** `GET /reception/bookings/:bookingId/summary`: one snapshot, then the view is logged in the same transaction. */
  @Transactional()
  async summary(bookingId: string): Promise<BookingHoverDto> {
    const tx = this.txHost.tx
    const row = await tx.booking.findFirstOrThrow({
      where: { id: bookingId, deletedAt: null },
      select: HOVER_BOOKING_SELECT,
    })
    const dto = await this.toDto(row, new Date())
    await this.dataAccess.recordView(tx, row.bookerProfileId, DataAccessKind.hover_view)
    return dto
  }

  /**
   * `POST /reception/bookings/summaries`: the same answers for the blocks on screen, in the order asked. An id that is
   * not a live booking of this centre is left out. Not a logged view.
   */
  @Transactional()
  async summaries(bookingIds: readonly string[]): Promise<BookingHoverDto[]> {
    const rows = await this.txHost.tx.booking.findMany({
      where: { id: { in: [...bookingIds] }, deletedAt: null },
      select: HOVER_BOOKING_SELECT,
    })
    const byId = new Map(rows.map((row) => [row.id, row]))
    const now = new Date()
    const answers: BookingHoverDto[] = []
    // One transaction holds one connection, so these reads run one after another anyway.
    for (const id of bookingIds) {
      const row = byId.get(id)
      if (row) answers.push(await this.toDto(row, now))
    }
    return answers
  }

  private async toDto(row: HoverBookingRow, now: Date): Promise<BookingHoverDto> {
    const tx = this.txHost.tx
    const { timezone } = this.centre()
    const profileId = row.bookerProfileId
    // The groups that price this booking: valid on its date of play (pricing Choice 37), not on today.
    const memberships = await tx.customerGroupMembership.findMany({
      where: {
        ...validMembershipsOn(profileId, localPartsOf(row.startsAt, timezone).date, now),
        group: { archivedAt: null },
      },
      select: HOVER_MEMBERSHIP_SELECT,
      orderBy: [{ group: { sortOrder: 'asc' } }, { groupId: 'asc' }, { id: 'asc' }],
    })
    const notes = await tx.customerNote.findMany({
      where: { customerProfileId: profileId },
      select: HOVER_NOTE_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: HOVER_NOTES_MAX,
    })
    const noteCount = await tx.customerNote.count({ where: { customerProfileId: profileId } })
    const settledMinor = (await this.settlement.settledByBooking(tx, [row.id])).get(row.id) ?? 0
    const use = (await this.benefitCards.usesOf(tx, [row.id])).get(row.id) ?? null
    const owedMinor = await this.settlement.owedPastDue(tx, profileId, now)
    // The limit only matters when no staff block wins over it (customers' standing rule).
    const limited =
      row.bookerProfile.blockedAt === null && (await this.customerBookings.limitOf(tx, profileId, now)).limited
    const { checkInMode } = await tx.centreSettings.findFirstOrThrow({ select: { checkInMode: true } })
    return this.mapper.mapBookingHoverToDto(row, {
      passUse: (await this.products.passUsesOf(tx, [row.id])).get(row.id) ?? null,
      memberships,
      notes,
      noteCount,
      settledMinor,
      endedOutstandingMinor: isEnded(row, now)
        ? ((await this.settlement.outstandingByBooking(tx, [row.id])).get(row.id) ?? 0)
        : null,
      use,
      owedMinor,
      limited,
      checkInMode,
      timezone,
      now,
    })
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A reception route ran without a resolved centre.')
    return centre
  }
}
