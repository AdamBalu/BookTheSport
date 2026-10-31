import { Injectable } from '@nestjs/common'

import {
  CustomerGroup,
  CustomerGroupMembership,
  CustomerProfile,
  GroupJoinRule,
  Person,
} from '../../../generated/prisma'
import { CustomerBookingSummary } from '../../booking/customer-summary/customer-bookings.reader'
import { toLocalDate } from '../../catalogue/availability/local-time'
import { CustomerHitDto, HitGroupDto } from './customer-search.dto'
import { CustomerStandingEnum, DeskJoinRuleEnum } from './customer-search.enum'
import { CustomerSearchRow } from './customer-search.repository'

/** At most three group badges on a hit or a row (customers design §4.2). */
const HIT_GROUPS_MAX = 3
const EXACT_TIER = 0
const JOIN_RULES: Record<GroupJoinRule, DeskJoinRuleEnum> = {
  automatic: DeskJoinRuleEnum.AUTOMATIC,
  manual: DeskJoinRuleEnum.MANUAL,
  desk_verified: DeskJoinRuleEnum.DESK_VERIFIED,
  membership: DeskJoinRuleEnum.MEMBERSHIP,
}

/** A matched profile as the search re-reads it under RLS: contact, account link, block and the self person's name. */
export type SearchProfile = Pick<
  CustomerProfile,
  'id' | 'customerNumber' | 'emailNormalized' | 'phoneE164' | 'userAccountId' | 'blockedAt'
> & { people: Pick<Person, 'firstName' | 'lastName'>[] }

/** A membership valid today, in the groups' sort order. */
export type SearchMembership = Pick<CustomerGroupMembership, 'groupId' | 'validUntil'> & {
  group: Pick<CustomerGroup, 'name' | 'joinRule'>
}

export interface SearchProfileExtra {
  groups: SearchMembership[]
  summary: CustomerBookingSummary
}

@Injectable()
export class CustomerSearchMapper {
  toHit(row: CustomerSearchRow, profile: SearchProfile, extra: SearchProfileExtra): CustomerHitDto {
    const { summary } = extra
    return {
      ...this.toContact(profile),
      matchedBy: row.matchedBy,
      exact: row.tier === EXACT_TIER,
      groups: this.toGroups(extra.groups),
      owedMinor: summary.owedMinor,
      nextBooking: summary.nextBooking,
      standing: this.toStanding(profile, summary),
    }
  }

  /** The fields a hit and a list row share. */
  toContact(
    profile: SearchProfile,
  ): Pick<CustomerHitDto, 'id' | 'customerNumber' | 'firstName' | 'lastName' | 'phoneE164' | 'email' | 'hasAccount'> {
    const [self] = profile.people
    if (!self) throw new Error(`Customer profile ${profile.id} has no self person.`)
    return {
      id: profile.id,
      customerNumber: profile.customerNumber,
      firstName: self.firstName,
      lastName: self.lastName,
      phoneE164: profile.phoneE164,
      email: profile.emailNormalized,
      hasAccount: profile.userAccountId !== null,
    }
  }

  toGroups(memberships: readonly SearchMembership[]): HitGroupDto[] {
    return memberships.slice(0, HIT_GROUPS_MAX).map((membership) => ({
      groupId: membership.groupId,
      name: membership.group.name,
      joinRule: JOIN_RULES[membership.group.joinRule],
      validUntil: membership.validUntil ? toLocalDate(membership.validUntil) : null,
    }))
  }

  /** A staff block first (CUS-7), then the online booking limit (BKG-7). */
  toStanding(profile: Pick<SearchProfile, 'blockedAt'>, summary: CustomerBookingSummary): CustomerStandingEnum | null {
    if (profile.blockedAt) return CustomerStandingEnum.BLOCKED
    return summary.limited ? CustomerStandingEnum.LIMITED : null
  }
}
