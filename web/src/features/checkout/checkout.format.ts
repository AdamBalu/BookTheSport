import type { TFunction } from 'i18next'
import type { BookingLineDto } from 'src/api/model'

const sum = (lines: BookingLineDto[]) => lines.reduce((total, line) => total + line.amountMinor, 0)

// "Sleva 20 %", or "Sleva" for an amount: the api's label carries no word (G-V8).
export const discountName = (t: TFunction, label: string | null) =>
  label === null ? t('checkout.code.discount') : t('checkout.code.discountLabel', { label })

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
