import { addDays, isoOf } from 'src/utils/localTime'

import type { CardGroupValidityDto, CustomerCardDto, CustomerMembershipDto } from 'src/api/model'

// A desk-verified group whose validity is the document's expiry is the student group of the mockup ("Student",
// "Ověřit studenta"). The membership carries no rule, so it is read from the grantable group (empty for support).
export const isDocumentGroup = (card: CustomerCardDto, groupId: string) =>
  card.grantableGroups.some(
    (group) => group.groupId === groupId && group.joinRule === 'desk_verified' && group.validity.kind === 'document',
  )

// The membership the customer holds in a group today or later, which a grant into that group renews (§2.4).
export const currentMembership = (card: CustomerCardDto, groupId: string): CustomerMembershipDto | undefined =>
  card.groups.find((membership) => membership.groupId === groupId)

const MONTHS_PER_YEAR = 12
const MMDD_MONTH = 100
const LEAP_DAY = 229
const FEB_28 = 228

const isLeapYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

// The validUntil a grant today would get (null = permanent), as the api's defaultValidUntil computes it, so the dialog
// can say "Platí do 30. 6. 2027" before the grant; a document group takes the date entered instead (undefined).
export const grantValidUntil = (validity: CardGroupValidityDto, today: string): string | null | undefined => {
  const [year = 0, month = 1, day = 1] = today.split('-').map(Number)
  switch (validity.kind) {
    case 'permanent':
      return null
    case 'until_date':
      return validity.untilDate ?? undefined
    case 'yearly': {
      if (validity.untilMmdd === null) return undefined
      const mmdd = validity.untilMmdd
      const on = (y: number) => {
        const bound = mmdd === LEAP_DAY && !isLeapYear(y) ? FEB_28 : mmdd
        return isoOf(y, Math.floor(bound / MMDD_MONTH), bound % MMDD_MONTH)
      }
      return on(year) >= today ? on(year) : on(year + 1)
    }
    case 'months': {
      if (validity.months === null) return undefined
      const index = year * MONTHS_PER_YEAR + (month - 1) + validity.months
      const [toYear, toMonth] = [Math.floor(index / MONTHS_PER_YEAR), (index % MONTHS_PER_YEAR) + 1]
      const last = daysInMonth(toYear, toMonth)
      return day > last ? isoOf(toYear, toMonth, last) : addDays(isoOf(toYear, toMonth, day), -1)
    }
    case 'document':
      return undefined
  }
}
