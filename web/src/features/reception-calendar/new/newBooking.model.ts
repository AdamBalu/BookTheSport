import type { CalendarBookingDto, CustomerCardDto, ReceptionDayDto } from 'src/api/model'
import type { PickedCustomer } from 'src/components/customer-search/useCustomerSearch'

// What opens the dialog (§7.3): the activity and day, from a slot also its court and start (an instant of the day's
// grid), and the customer preselected from a card (T10).
export type NewBookingTarget = {
  activityId: string
  date: string
  resourceId?: string
  startsAt?: string
  customer?: PickedCustomer
}

export type SlotState = 'free' | 'taken' | 'closed'

// Where a booking starting at a minute must end at the latest, and what stops it there.
export type SlotLimit = { endMinute: number; obstacle: 'booking' | 'closed' }

// Every shown booking holds its time (XC-7) except imported history, which the exclusion leaves out.
const holdsTime = (booking: CalendarBookingDto) => booking.origin !== 'imported_history'

const busyOn = (day: ReceptionDayDto, resourceId: string) =>
  day.bookings.filter((booking) => booking.resourceId === resourceId && holdsTime(booking))

const bookableAt = (day: ReceptionDayDto, resourceId: string, minute: number) =>
  day.resources
    .find((resource) => resource.id === resourceId)
    ?.bookable.find((range) => range.startMinute <= minute && minute < range.endMinute)

// A court at a start: inside its staff-bookable time and not inside another booking.
export const slotState = (day: ReceptionDayDto, resourceId: string, minute: number): SlotState => {
  if (!bookableAt(day, resourceId, minute)) return 'closed'
  const taken = busyOn(day, resourceId).some((booking) => booking.startMinute <= minute && minute < booking.endMinute)
  return taken ? 'taken' : 'free'
}

// The latest end of a booking from a free start: the next booking or the end of the bookable range (G-R13).
const slotLimit = (day: ReceptionDayDto, resourceId: string, minute: number): SlotLimit | null => {
  const range = bookableAt(day, resourceId, minute)
  if (!range || slotState(day, resourceId, minute) !== 'free') return null
  const next = Math.min(
    ...busyOn(day, resourceId)
      .map((booking) => booking.startMinute)
      .filter((start) => start > minute),
  )
  return next < range.endMinute
    ? { endMinute: next, obstacle: 'booking' }
    : { endMinute: range.endMinute, obstacle: 'closed' }
}

// The latest end for several courts at one start: the earliest of their limits, a court not free there aside.
export const courtsLimit = (day: ReceptionDayDto, resourceIds: readonly string[], minute: number) =>
  resourceIds
    .map((id) => slotLimit(day, id, minute))
    .reduce<SlotLimit | null>((low, limit) => (low && (!limit || low.endMinute <= limit.endMinute) ? low : limit), null)

// A court at a start as the dialog sees it: `justTaken` holds what the api has just refused, ahead of the day's read.
export const courtState = (day: ReceptionDayDto, resourceId: string, minute: number, justTaken: readonly string[]) =>
  justTaken.includes(resourceId) ? 'taken' : slotState(day, resourceId, minute)

export const fits = (limit: SlotLimit | null, minute: number, minutes: number) =>
  limit !== null && minute + minutes <= limit.endMinute

// The slot starts a desk booking may take: from the slot that contains now on (§2.3), keyed by the api's instant.
export const deskStarts = (day: ReceptionDayDto) =>
  day.grid.filter((row) => day.nowMinute === null || row.minute + day.slotMinutes > day.nowMinute)

const PREFERRED_MINUTES = 60

// The length a new booking starts with: an hour when it fits (as drawn), else the longest that fits below it; with no
// slot chosen yet, an hour when the activity offers it.
export const defaultMinutes = (lengths: readonly number[], limit: SlotLimit | null, minute: number) => {
  const fitting = limit === null ? lengths : lengths.filter((length) => fits(limit, minute, length))
  if (fitting.includes(PREFERRED_MINUTES)) return PREFERRED_MINUTES
  return fitting.filter((length) => length < PREFERRED_MINUTES).at(-1) ?? fitting[0] ?? lengths[0] ?? null
}

// A survivor of a merge (CUSTOMER_MERGED) read from its card, in the shape a pick hands back.
export const pickedFromCard = (card: CustomerCardDto): PickedCustomer => ({
  id: card.id,
  firstName: card.firstName,
  lastName: card.lastName,
  phoneE164: card.phoneE164,
  groups: card.groups
    .filter((group) => group.revokedAt === null)
    .map(({ groupId, groupName, joinRule, validUntil }) => ({ groupId, name: groupName, joinRule, validUntil })),
  owedMinor: card.debt.owedMinor,
  standing: card.blocked ? 'blocked' : card.limit.limited ? 'limited' : null,
})
