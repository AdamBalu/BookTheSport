import { ApiProperty } from '@nestjs/swagger'
import { IsEnum } from 'class-validator'

import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { LanguageEnum } from '../../centre/centre-context.enum'
import { PaginatedQuery } from '../../common/dto/paginator.dto'
import {
  CustomerBookingScopeEnum,
  DebtItemKindEnum,
  DeskBookingStatusEnum,
  DeskGroupJoinRuleEnum,
  DeskGroupValidityKindEnum,
  DeskPaymentStateEnum,
  DeskTopUpRuleModeEnum,
  GroupMembershipSourceEnum,
} from './customer-card.enum'

/** CUS-7: the staff block; the reason is staff-internal and never reaches the customer. */
export class CustomerBlockDto {
  @ApiProperty({ type: Date })
  since: Date

  @ApiProperty()
  reason: string

  /** The blocking staff member's name; null before they activated their account (ADR-0023). */
  @ApiProperty({ type: String, nullable: true })
  byName: string | null
}

/** A group's validity rule, as a grant into it copies it (XC-26). */
export class CardGroupValidityDto {
  @ApiProperty({ enum: DeskGroupValidityKindEnum, enumName: 'GroupValidityKind' })
  kind: DeskGroupValidityKindEnum

  @ApiProperty({ type: String, nullable: true, format: 'date' })
  untilDate: string | null

  /** `yearly`: MMDD, e.g. 630 = 30 June. */
  @ApiProperty({ type: 'integer', nullable: true })
  untilMmdd: number | null

  @ApiProperty({ type: 'integer', nullable: true })
  months: number | null
}

/** A group the viewer may grant at the desk (CUS-3): desk-verified, and manual for a centre admin. */
export class GrantableGroupDto {
  @ApiProperty({ format: 'uuid' })
  groupId: string

  @ApiProperty()
  name: string

  @ApiProperty({ enum: DeskGroupJoinRuleEnum, enumName: 'GroupJoinRule' })
  joinRule: DeskGroupJoinRuleEnum

  @ApiProperty({ type: CardGroupValidityDto })
  validity: CardGroupValidityDto
}

/** A membership the customer holds today or later (PRC-3, STU-1). */
export class CustomerMembershipDto {
  @ApiProperty({ type: 'integer' })
  id: number

  @ApiProperty({ format: 'uuid' })
  groupId: string

  @ApiProperty()
  groupName: string

  @ApiProperty({ enum: DeskGroupJoinRuleEnum, enumName: 'GroupJoinRule' })
  joinRule: DeskGroupJoinRuleEnum

  @ApiProperty({ enum: GroupMembershipSourceEnum, enumName: 'GroupMembershipSource' })
  source: GroupMembershipSourceEnum

  @ApiProperty({ format: 'date' })
  validFrom: string

  /** null = permanent. */
  @ApiProperty({ type: String, nullable: true, format: 'date' })
  validUntil: string | null

  @ApiProperty({ type: String, nullable: true })
  grantedByName: string | null

  @ApiProperty({ type: Date })
  grantedAt: Date

  /** The viewer may revoke it here (not a membership product's, not a manual group's for reception). */
  @ApiProperty()
  revocable: boolean

  @ApiProperty({ type: Date, nullable: true })
  revokedAt: Date | null
}

/** The booking an unpaid item belongs to. */
export class DebtBookingDto {
  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ type: 'integer' })
  startMinute: number

  @ApiProperty()
  activityName: string

  @ApiProperty()
  resourceName: string

  @ApiProperty()
  payLater: boolean
}

/** One unpaid item ("Storno poplatek 50 % · Pozdní zrušení · St 22. 10. · 18:00 Kurt 4 · platba na místě"). */
export class DebtItemDto {
  @ApiProperty({ format: 'uuid' })
  orderId: string

  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  bookingId: string | null

  @ApiProperty({ enum: DebtItemKindEnum, enumName: 'DebtItemKind' })
  kind: DebtItemKindEnum

  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ type: 'integer' })
  outstandingMinor: number

  @ApiProperty({ type: Date })
  dueAt: Date

  @ApiProperty({ type: DebtBookingDto, nullable: true })
  booking: DebtBookingDto | null

  /** The policy's percent tier the fee was charged at, in basis points; null for a fixed fee or a charge. */
  @ApiProperty({ type: 'integer', nullable: true })
  feeRateBp: number | null

  /** The source's own wording of an imported fee, in place of the kind's; null for a fee of ours or a charge. */
  @ApiProperty({ type: String, nullable: true })
  label: string | null
}

/** BKG-13: what the customer owes past due, and the items it is made of. */
export class CustomerDebtDto {
  @ApiProperty({ type: 'integer' })
  owedMinor: number

  @ApiProperty({ type: [DebtItemDto] })
  items: DebtItemDto[]
}

/**
 * Plan §1: the centre's top-up rule against this customer. The desk books anyway; `missingMinor` above 0 means the rule
 * stops them online. `currentMinor` is null when the rule doesn't ask them (they have had a booking).
 */
export class CustomerTopUpRuleDto {
  @ApiProperty({ enum: DeskTopUpRuleModeEnum, enumName: 'DeskTopUpRuleMode' })
  mode: DeskTopUpRuleModeEnum

  @ApiProperty({ type: 'integer' })
  requiredMinor: number

  @ApiProperty({ type: 'integer', nullable: true })
  currentMinor: number | null

  @ApiProperty({ type: 'integer' })
  missingMinor: number
}

/** BKG-7: the centre's rule, the customer's strikes in its window and whether they are limited online now. */
export class CustomerLimitDto {
  /** The rule is on (`count > 0`). */
  @ApiProperty()
  enabled: boolean

  @ApiProperty({ type: 'integer' })
  count: number

  @ApiProperty({ type: 'integer' })
  periodDays: number

  @ApiProperty({ type: 'integer' })
  depositMinor: number

  @ApiProperty({ type: 'integer' })
  strikes: number

  @ApiProperty({ type: 'integer' })
  lateCancels: number

  @ApiProperty({ type: 'integer' })
  noShows: number

  @ApiProperty()
  limited: boolean

  /** Strikes before this instant no longer count. */
  @ApiProperty({ type: Date, nullable: true })
  liftedAt: Date | null
}

export class CustomerBookingPaymentDto {
  @ApiProperty({ enum: DeskPaymentStateEnum, enumName: 'PaymentState' })
  state: DeskPaymentStateEnum

  @ApiProperty()
  payLater: boolean

  @ApiProperty({ type: 'integer' })
  outstandingMinor: number
}

/** A booking of the customer, as the card and the history dialog list it. */
export class CustomerBookingDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  /** The centre-local date of the start. */
  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ type: 'integer' })
  startMinute: number

  /** 1440 for an end at midnight. */
  @ApiProperty({ type: 'integer' })
  endMinute: number

  @ApiProperty({ type: 'integer' })
  minutes: number

  @ApiProperty()
  activityName: string

  @ApiProperty()
  resourceName: string

  /** Effective (a stale hold reads `expired`). */
  @ApiProperty({ enum: DeskBookingStatusEnum, enumName: 'BookingStatus' })
  status: DeskBookingStatusEnum

  @ApiProperty({ type: CustomerBookingPaymentDto })
  payment: CustomerBookingPaymentDto

  @ApiProperty({ type: 'integer', nullable: true })
  feeMinor: number | null
}

export class CustomerCardBookingsDto {
  /** Taking place and not over, by start (today's first), at most 5. */
  @ApiProperty({ type: [CustomerBookingDto] })
  upcoming: CustomerBookingDto[]

  /** Bookings ever confirmed. */
  @ApiProperty({ type: 'integer' })
  historyCount: number
}

/** One side of a possible duplicate (CUS-4). */
export class ProfileSideDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty()
  customerNumber: string

  @ApiProperty()
  firstName: string

  @ApiProperty()
  lastName: string

  @ApiProperty({ type: String, nullable: true })
  phoneE164: string | null

  @ApiProperty({ type: String, nullable: true })
  email: string | null

  @ApiProperty()
  hasAccount: boolean

  @ApiProperty({ type: Date })
  createdAt: Date

  /** Bookings ever confirmed. */
  @ApiProperty({ type: 'integer' })
  bookingCount: number
}

/** A staff note on the customer: plain text (XC-19). */
export class CustomerNoteDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty()
  text: string

  @ApiProperty({ type: String, nullable: true })
  authorName: string | null

  @ApiProperty({ type: Date })
  createdAt: Date

  /** The viewer wrote it or is a centre admin. */
  @ApiProperty()
  deletable: boolean
}

/** Who is looking: staff by role, or platform support (read-only). */
export class CardViewerDto {
  @ApiProperty()
  support: boolean

  @ApiProperty({ enum: StaffRoleEnum, enumName: 'StaffRole', nullable: true })
  role: StaffRoleEnum | null
}

/** CUS-2: everything the desk checks about one customer (customers design §2.3, §4.2). */
export class CustomerCardDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  /** Set: the profile was anonymised (GDPR-1); the card is read-only and every desk write answers 409. */
  @ApiProperty({ type: Date, nullable: true })
  anonymisedAt: Date | null

  @ApiProperty()
  customerNumber: string

  /** The centre-local date the profile was created. */
  @ApiProperty({ format: 'date' })
  customerSince: string

  /** Data migration design §10.3: when the profile's earliest source id arrived; null when not imported, and after erasure. */
  @ApiProperty({ type: Date, nullable: true })
  importedAt: Date | null

  @ApiProperty()
  firstName: string

  @ApiProperty()
  lastName: string

  @ApiProperty({ type: String, nullable: true })
  phoneE164: string | null

  @ApiProperty({ type: String, nullable: true })
  email: string | null

  @ApiProperty({ enum: LanguageEnum, enumName: 'Language' })
  language: LanguageEnum

  @ApiProperty()
  hasAccount: boolean

  @ApiProperty()
  trustedPayLater: boolean

  @ApiProperty({ type: CustomerBlockDto, nullable: true })
  blocked: CustomerBlockDto | null

  /** Not revoked, valid today or later, by the group's order. */
  @ApiProperty({ type: [CustomerMembershipDto] })
  groups: CustomerMembershipDto[]

  @ApiProperty({ type: [GrantableGroupDto] })
  grantableGroups: GrantableGroupDto[]

  @ApiProperty({ type: CustomerDebtDto })
  debt: CustomerDebtDto

  @ApiProperty({ type: CustomerLimitDto })
  limit: CustomerLimitDto

  /** Null while the rule is off or Kredit is. */
  @ApiProperty({ type: CustomerTopUpRuleDto, nullable: true })
  topUpRule: CustomerTopUpRuleDto | null

  @ApiProperty({ type: CustomerCardBookingsDto })
  bookings: CustomerCardBookingsDto

  /** Same phone, not merged, not dismissed; at most 3. */
  @ApiProperty({ type: [ProfileSideDto] })
  duplicates: ProfileSideDto[]

  /** The newest 50, newest first. */
  @ApiProperty({ type: [CustomerNoteDto] })
  notes: CustomerNoteDto[]

  @ApiProperty({ type: 'integer' })
  noteCount: number

  @ApiProperty({ type: CardViewerDto })
  viewer: CardViewerDto
}

/** `GET /customers/:customerId/bookings`: one of the history dialog's lists, paged. */
export class CustomerBookingsQuery extends PaginatedQuery {
  @ApiProperty({ enum: CustomerBookingScopeEnum, enumName: 'CustomerBookingScope' })
  @IsEnum(CustomerBookingScopeEnum)
  scope: CustomerBookingScopeEnum
}
