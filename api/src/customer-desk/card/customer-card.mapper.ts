import { Injectable } from '@nestjs/common'

import {
  GroupJoinRule,
  GroupMembershipSource,
  GroupValidityKind,
  Language,
  PersonRelation,
  Prisma,
} from '../../../generated/prisma'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import type {
  CustomerBookingRow,
  CustomerCardBookings,
  CustomerDebtKind,
  CustomerPaymentState,
  CustomerTopUpRule,
} from '../../booking/customer-summary/customer-bookings.reader'
import { todayIn, toLocalDate } from '../../catalogue/availability/local-time'
import { LanguageEnum } from '../../centre/centre-context.enum'
import {
  CustomerBlockDto,
  CustomerBookingDto,
  CustomerCardDto,
  CustomerMembershipDto,
  CustomerNoteDto,
  ProfileSideDto,
} from './customer-card.dto'
import {
  DebtItemKindEnum,
  DeskBookingStatusEnum,
  DeskGroupJoinRuleEnum,
  DeskGroupValidityKindEnum,
  DeskPaymentStateEnum,
  DeskTopUpRuleModeEnum,
  GroupMembershipSourceEnum,
} from './customer-card.enum'

const TOP_UP_RULE_MODES: Record<CustomerTopUpRule['mode'], DeskTopUpRuleModeEnum> = {
  first_booking: DeskTopUpRuleModeEnum.FIRST_BOOKING,
  every_booking: DeskTopUpRuleModeEnum.EVERY_BOOKING,
}

/** A staff member's shown name (ADR-0023): only once they activated their account. */
const STAFF_NAME_SELECT = {
  activatedAt: true,
  userAccount: { select: { firstName: true, lastName: true } },
} satisfies Prisma.StaffMemberSelect

type StaffNameModel = Prisma.StaffMemberGetPayload<{ select: typeof STAFF_NAME_SELECT }>

const SELF_PERSON = {
  where: { relation: PersonRelation.self },
  select: { firstName: true, lastName: true },
  orderBy: { createdAt: 'asc' },
  take: 1,
} satisfies Prisma.CustomerProfile$peopleArgs

/** The block columns and who set it, as the card and the block route answer them. */
export const BLOCK_SELECT = {
  blockedAt: true,
  blockReason: true,
  blockedByStaff: { select: STAFF_NAME_SELECT },
} satisfies Prisma.CustomerProfileSelect

type BlockModel = Prisma.CustomerProfileGetPayload<{ select: typeof BLOCK_SELECT }>

export const CARD_PROFILE_SELECT = {
  id: true,
  customerNumber: true,
  createdAt: true,
  phoneE164: true,
  emailNormalized: true,
  language: true,
  userAccountId: true,
  trustedPayLater: true,
  mergedIntoId: true,
  anonymisedAt: true,
  ...BLOCK_SELECT,
  people: SELF_PERSON,
} satisfies Prisma.CustomerProfileSelect

type CardProfileModel = Prisma.CustomerProfileGetPayload<{ select: typeof CARD_PROFILE_SELECT }>

export const SIDE_PROFILE_SELECT = {
  id: true,
  customerNumber: true,
  createdAt: true,
  phoneE164: true,
  emailNormalized: true,
  userAccountId: true,
  people: SELF_PERSON,
} satisfies Prisma.CustomerProfileSelect

type SideProfileModel = Prisma.CustomerProfileGetPayload<{ select: typeof SIDE_PROFILE_SELECT }>

export const CARD_MEMBERSHIP_SELECT = {
  id: true,
  groupId: true,
  source: true,
  membershipId: true,
  validFrom: true,
  validUntil: true,
  revokedAt: true,
  createdAt: true,
  group: { select: { name: true, joinRule: true } },
  grantedByStaff: { select: STAFF_NAME_SELECT },
} satisfies Prisma.CustomerGroupMembershipSelect

type CardMembershipModel = Prisma.CustomerGroupMembershipGetPayload<{ select: typeof CARD_MEMBERSHIP_SELECT }>

export const GRANTABLE_GROUP_SELECT = {
  id: true,
  name: true,
  joinRule: true,
  validityKind: true,
  validUntilDate: true,
  validUntilMmdd: true,
  validityMonths: true,
} satisfies Prisma.CustomerGroupSelect

type GrantableGroupModel = Prisma.CustomerGroupGetPayload<{ select: typeof GRANTABLE_GROUP_SELECT }>

export const CARD_NOTE_SELECT = {
  id: true,
  text: true,
  createdAt: true,
  authorStaffId: true,
  authorStaff: { select: STAFF_NAME_SELECT },
} satisfies Prisma.CustomerNoteSelect

type CardNoteModel = Prisma.CustomerNoteGetPayload<{ select: typeof CARD_NOTE_SELECT }>

/** Who opens the card: a staff member of the centre (support viewers join with XC-20). */
export interface CardViewer {
  staffMemberId: string | null
  role: StaffRoleEnum | null
  support: boolean
}

export interface CustomerCardExtra {
  importedAt: Date | null
  memberships: readonly CardMembershipModel[]
  grantable: readonly GrantableGroupModel[]
  summary: CustomerCardBookings
  duplicates: readonly SideProfileModel[]
  bookingCounts: ReadonlyMap<string, number>
  notes: readonly CardNoteModel[]
  noteCount: number
  viewer: CardViewer
  timezone: string
}

const LANGUAGES: Record<Language, LanguageEnum> = { cs: LanguageEnum.CS, en: LanguageEnum.EN }
const JOIN_RULES: Record<GroupJoinRule, DeskGroupJoinRuleEnum> = {
  automatic: DeskGroupJoinRuleEnum.AUTOMATIC,
  manual: DeskGroupJoinRuleEnum.MANUAL,
  desk_verified: DeskGroupJoinRuleEnum.DESK_VERIFIED,
  membership: DeskGroupJoinRuleEnum.MEMBERSHIP,
}
const VALIDITY_KINDS: Record<GroupValidityKind, DeskGroupValidityKindEnum> = {
  permanent: DeskGroupValidityKindEnum.PERMANENT,
  until_date: DeskGroupValidityKindEnum.UNTIL_DATE,
  yearly: DeskGroupValidityKindEnum.YEARLY,
  months: DeskGroupValidityKindEnum.MONTHS,
  document: DeskGroupValidityKindEnum.DOCUMENT,
}
const SOURCES: Record<GroupMembershipSource, GroupMembershipSourceEnum> = {
  manual: GroupMembershipSourceEnum.MANUAL,
  desk_verified: GroupMembershipSourceEnum.DESK_VERIFIED,
  customer_claimed: GroupMembershipSourceEnum.CUSTOMER_CLAIMED,
  membership: GroupMembershipSourceEnum.MEMBERSHIP,
  imported: GroupMembershipSourceEnum.IMPORTED,
}
const STATUSES: Record<CustomerBookingRow['status'], DeskBookingStatusEnum> = {
  held: DeskBookingStatusEnum.HELD,
  confirmed_unpaid: DeskBookingStatusEnum.CONFIRMED_UNPAID,
  confirmed_paid: DeskBookingStatusEnum.CONFIRMED_PAID,
  checked_in: DeskBookingStatusEnum.CHECKED_IN,
  completed: DeskBookingStatusEnum.COMPLETED,
  cancelled: DeskBookingStatusEnum.CANCELLED,
  no_show: DeskBookingStatusEnum.NO_SHOW,
  expired: DeskBookingStatusEnum.EXPIRED,
}
const PAYMENT_STATES: Record<CustomerPaymentState, DeskPaymentStateEnum> = {
  paid: DeskPaymentStateEnum.PAID,
  partly_paid: DeskPaymentStateEnum.PARTLY_PAID,
  unpaid: DeskPaymentStateEnum.UNPAID,
}
const DEBT_KINDS: Record<CustomerDebtKind, DebtItemKindEnum> = {
  cancellation_fee: DebtItemKindEnum.CANCELLATION_FEE,
  no_show_fee: DebtItemKindEnum.NO_SHOW_FEE,
  charge: DebtItemKindEnum.CHARGE,
}

/** The customer's own name: their self person (every profile has one). */
function selfName(profile: { id: string; people: readonly { firstName: string; lastName: string }[] }) {
  const [self] = profile.people
  if (!self) throw new Error(`Customer profile ${profile.id} has no self person.`)
  return self
}

@Injectable()
export class CustomerCardMapper {
  mapCustomerCardToDto(profile: CardProfileModel, extra: CustomerCardExtra): CustomerCardDto {
    const { summary, viewer } = extra
    const self = selfName(profile)
    return {
      id: profile.id,
      anonymisedAt: profile.anonymisedAt,
      customerNumber: profile.customerNumber,
      customerSince: todayIn(extra.timezone, profile.createdAt),
      importedAt: extra.importedAt,
      firstName: self.firstName,
      lastName: self.lastName,
      phoneE164: profile.phoneE164,
      email: profile.emailNormalized,
      language: LANGUAGES[profile.language],
      hasAccount: profile.userAccountId !== null,
      trustedPayLater: profile.trustedPayLater,
      blocked: this.mapCustomerBlockToDto(profile),
      groups: extra.memberships.map((membership) => this.mapCustomerMembershipToDto(membership, viewer)),
      grantableGroups: extra.grantable.map((group) => ({
        groupId: group.id,
        name: group.name,
        joinRule: JOIN_RULES[group.joinRule],
        validity: {
          kind: VALIDITY_KINDS[group.validityKind],
          untilDate: group.validUntilDate === null ? null : toLocalDate(group.validUntilDate),
          untilMmdd: group.validUntilMmdd,
          months: group.validityMonths,
        },
      })),
      debt: {
        owedMinor: summary.debt.owedMinor,
        items: summary.debt.items.map((item) => ({
          orderId: item.orderId,
          bookingId: item.bookingId,
          kind: DEBT_KINDS[item.kind],
          amountMinor: item.amountMinor,
          outstandingMinor: item.outstandingMinor,
          dueAt: item.dueAt,
          booking: item.booking,
          feeRateBp: item.feeRateBp,
          label: item.label,
        })),
      },
      limit: summary.limit,
      topUpRule:
        summary.topUpRule === null ? null : { ...summary.topUpRule, mode: TOP_UP_RULE_MODES[summary.topUpRule.mode] },
      bookings: {
        upcoming: this.mapArrayCustomerBookingToDto(summary.upcoming),
        historyCount: summary.historyCount,
      },
      duplicates: extra.duplicates.map((side) => this.mapProfileSideToDto(side, extra.bookingCounts.get(side.id) ?? 0)),
      notes: extra.notes.map((note) => this.mapCustomerNoteToDto(note, viewer)),
      noteCount: extra.noteCount,
      viewer: { support: viewer.support, role: viewer.role },
    }
  }

  /** CUS-7: the staff block, or null; the reason is staff-internal. */
  mapCustomerBlockToDto(profile: BlockModel): CustomerBlockDto | null {
    if (profile.blockedAt === null || profile.blockReason === null) return null
    return { since: profile.blockedAt, reason: profile.blockReason, byName: this.staffName(profile.blockedByStaff) }
  }

  mapCustomerNoteToDto(note: CardNoteModel, viewer: CardViewer): CustomerNoteDto {
    return {
      id: note.id,
      text: note.text,
      authorName: this.staffName(note.authorStaff),
      createdAt: note.createdAt,
      deletable:
        !viewer.support && (viewer.role === StaffRoleEnum.CENTRE_ADMIN || note.authorStaffId === viewer.staffMemberId),
    }
  }

  mapCustomerMembershipToDto(membership: CardMembershipModel, viewer: CardViewer): CustomerMembershipDto {
    const { joinRule } = membership.group
    return {
      id: membership.id,
      groupId: membership.groupId,
      groupName: membership.group.name,
      joinRule: JOIN_RULES[joinRule],
      source: SOURCES[membership.source],
      validFrom: toLocalDate(membership.validFrom),
      validUntil: membership.validUntil === null ? null : toLocalDate(membership.validUntil),
      grantedByName: membership.grantedByStaff === null ? null : this.staffName(membership.grantedByStaff),
      grantedAt: membership.createdAt,
      // §2.4: a membership's row, sold or imported, is managed there; a manual group is the centre admin's (call 15).
      revocable:
        !viewer.support &&
        membership.source !== GroupMembershipSource.membership &&
        membership.membershipId === null &&
        joinRule !== GroupJoinRule.automatic &&
        (joinRule !== GroupJoinRule.manual || viewer.role === StaffRoleEnum.CENTRE_ADMIN),
      revokedAt: membership.revokedAt,
    }
  }

  mapArrayCustomerBookingToDto(rows: readonly CustomerBookingRow[]): CustomerBookingDto[] {
    return rows.map((row) => ({
      id: row.id,
      date: row.date,
      startMinute: row.startMinute,
      endMinute: row.endMinute,
      minutes: row.minutes,
      activityName: row.activityName,
      resourceName: row.resourceName,
      status: STATUSES[row.status],
      payment: {
        state: PAYMENT_STATES[row.payment.state],
        payLater: row.payment.payLater,
        outstandingMinor: row.payment.outstandingMinor,
      },
      feeMinor: row.feeMinor,
    }))
  }

  mapProfileSideToDto(profile: SideProfileModel, bookingCount: number): ProfileSideDto {
    const self = selfName(profile)
    return {
      id: profile.id,
      customerNumber: profile.customerNumber,
      firstName: self.firstName,
      lastName: self.lastName,
      phoneE164: profile.phoneE164,
      email: profile.emailNormalized,
      hasAccount: profile.userAccountId !== null,
      createdAt: profile.createdAt,
      bookingCount,
    }
  }

  private staffName(staff: StaffNameModel | null): string | null {
    if (!staff?.activatedAt) return null
    const name = [staff.userAccount.firstName, staff.userAccount.lastName].filter((part) => part).join(' ')
    return name === '' ? null : name
  }
}
