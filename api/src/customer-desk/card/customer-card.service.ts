import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { GroupJoinRule, ImportEntityType } from '../../../generated/prisma'
import { PersonalDataAccessService } from '../../audit/personal-data-access.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { CustomerBookingsReader } from '../../booking/customer-summary/customer-bookings.reader'
import { fromLocalDate, todayIn } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { LIVE_PROFILE } from '../../customer/live-profile'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { CustomerBookingDto, CustomerBookingsQuery, CustomerCardDto } from './customer-card.dto'
import { CustomerBookingScopeEnum } from './customer-card.enum'
import {
  CARD_MEMBERSHIP_SELECT,
  CARD_NOTE_SELECT,
  CARD_PROFILE_SELECT,
  CardViewer,
  CustomerCardMapper,
  GRANTABLE_GROUP_SELECT,
  SIDE_PROFILE_SELECT,
} from './customer-card.mapper'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** The card lists the newest notes only (customers design §4.2); `noteCount` says how many there are. */
const CARD_NOTES_MAX = 50
/** Possible duplicates shown on the card. */
const CARD_DUPLICATES_MAX = 3

/**
 * CUS-2 (customers design §2.3, §8.2): the customer card, composed from the profile, the memberships (pricing tables,
 * read directly as pricing reads profiles), the notes and duplicates, and booking's `CustomerBookingsReader`. Opening
 * it is a personal-data view (XC-16): one `card_view` per staff member and customer per 5 minutes.
 */
@Injectable()
export class CustomerCardService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly bookings: CustomerBookingsReader,
    private readonly dataAccess: PersonalDataAccessService,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly mapper: CustomerCardMapper,
  ) {}

  /** `GET /customers/:customerId/card`: one snapshot, then the view is logged in the same transaction. */
  @Transactional()
  async get(customerId: string): Promise<CustomerCardDto> {
    const tx = this.txHost.tx
    const now = new Date()
    const { timezone } = this.centre()
    const today = fromLocalDate(todayIn(timezone, now))
    const viewer = this.viewer()
    const profile = await tx.customerProfile.findUniqueOrThrow({
      where: { id: customerId },
      select: CARD_PROFILE_SELECT,
    })
    assertLive(profile)
    const memberships = await tx.customerGroupMembership.findMany({
      where: {
        customerProfileId: customerId,
        AND: [
          { OR: [{ revokedAt: null }, { revokedAt: { gt: now } }] },
          { OR: [{ validUntil: null }, { validUntil: { gte: today } }] },
        ],
      },
      select: CARD_MEMBERSHIP_SELECT,
      orderBy: [{ group: { sortOrder: 'asc' } }, { validFrom: 'asc' }, { id: 'asc' }],
    })
    const grantable = await tx.customerGroup.findMany({
      where: { archivedAt: null, joinRule: { in: grantableJoinRules(viewer) } },
      select: GRANTABLE_GROUP_SELECT,
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    })
    const summary = await this.bookings.card(tx, customerId, now)
    const duplicates = await this.duplicatesOf(tx, profile)
    const bookingCounts = await this.bookings.historyCounts(
      tx,
      duplicates.map((side) => side.id),
    )
    const notes = await tx.customerNote.findMany({
      where: { customerProfileId: customerId },
      select: CARD_NOTE_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: CARD_NOTES_MAX,
    })
    const noteCount = await tx.customerNote.count({ where: { customerProfileId: customerId } })
    const importedRef = await tx.externalRef.findFirst({
      where: { entityType: ImportEntityType.customer_profile, entityId: customerId },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    })
    await this.dataAccess.recordCardView(tx, customerId)
    return this.mapper.mapCustomerCardToDto(profile, {
      importedAt: importedRef?.createdAt ?? null,
      memberships,
      grantable,
      summary,
      duplicates,
      bookingCounts,
      notes,
      noteCount,
      viewer,
      timezone,
    })
  }

  /** `GET /customers/:customerId/bookings`: the history dialog's page and total from one snapshot. */
  @Transactional()
  async getBookings(
    customerId: string,
    query: CustomerBookingsQuery,
  ): Promise<{ data: CustomerBookingDto[]; total: number }> {
    const tx = this.txHost.tx
    const profile = await tx.customerProfile.findUniqueOrThrow({
      where: { id: customerId },
      select: { mergedIntoId: true },
    })
    assertLive(profile)
    const scope = query.scope === CustomerBookingScopeEnum.UPCOMING ? 'upcoming' : 'past'
    const page = await this.bookings.page(tx, customerId, scope, query, new Date())
    await this.dataAccess.recordSupportRead(tx, [customerId])
    return { data: this.mapper.mapArrayCustomerBookingToDto(page.data), total: page.total }
  }

  /** Same phone, live, not dismissed as a pair (customers design §2.9), oldest first. */
  private duplicatesOf(tx: TenantTx, profile: { id: string; phoneE164: string | null }) {
    if (profile.phoneE164 === null) return Promise.resolve([])
    return tx.customerProfile.findMany({
      where: {
        ...LIVE_PROFILE,
        phoneE164: profile.phoneE164,
        id: { not: profile.id },
        dismissalsAsA: { none: { profileBId: profile.id } },
        dismissalsAsB: { none: { profileAId: profile.id } },
      },
      select: SIDE_PROFILE_SELECT,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: CARD_DUPLICATES_MAX,
    })
  }

  private viewer(): CardViewer {
    const { staff } = this.actors.get()
    if (staff === null) return { staffMemberId: null, role: null, support: true }
    return { staffMemberId: staff.staffMemberId, role: staff.role, support: false }
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('The customer card needs a resolved centre (CentreScope required).')
    return centre
  }
}

/** A merged profile is a record of the merge: its card answers 409 `CUSTOMER_MERGED` with the survivor's id. */
function assertLive(profile: { mergedIntoId: string | null }): void {
  if (profile.mergedIntoId !== null)
    throw new AppException(
      HttpStatus.CONFLICT,
      ErrorCodeEnum.CUSTOMER_MERGED,
      'This customer was merged into another profile.',
      [profile.mergedIntoId],
    )
}

/** Desk-verified groups for reception and up, manual groups for the centre admin (architect's call 15); none for support. */
function grantableJoinRules(viewer: CardViewer): GroupJoinRule[] {
  if (viewer.support) return []
  return viewer.role === StaffRoleEnum.CENTRE_ADMIN
    ? [GroupJoinRule.manual, GroupJoinRule.desk_verified]
    : [GroupJoinRule.desk_verified]
}
