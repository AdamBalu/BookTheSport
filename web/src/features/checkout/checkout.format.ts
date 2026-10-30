import type { BookingLineDto } from 'src/api/model'

const MS_PER_SECOND = 1000
const SECONDS_PER_MINUTE = 60

// "14:32" for what is left of the hold, rounded up so 0:00 means it is gone.
export const formatHoldLeft = (ms: number) => {
  const seconds = Math.ceil(ms / MS_PER_SECOND)
  return `${String(Math.floor(seconds / SECONDS_PER_MINUTE))}:${String(seconds % SECONDS_PER_MINUTE).padStart(2, '0')}`
}

const sum = (lines: BookingLineDto[]) => lines.reduce((total, line) => total + line.amountMinor, 0)

// One court of the order quote as the summary shows it: its court time in one row, each surcharge and add-on in its
// own; `bookingMinor` is the court's own price (court time and surcharges, no add-ons).
export const courtSummary = (lines: BookingLineDto[], resourceId: string) => {
  const own = lines.filter((line) => line.resourceId === resourceId)
  const courtMinor = sum(own.filter((line) => line.kind === 'court_time'))
  const surcharges = own.filter((line) => line.kind === 'surcharge')
  return {
    courtMinor,
    bookingMinor: courtMinor + sum(surcharges),
    surcharges,
    addOns: own.filter((line) => line.kind === 'add_on'),
  }
}
