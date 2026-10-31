import type { BookingBenefitDto, BookingStatus } from 'src/api/model'

// Cards still waiting for the desk.
export const benefitPending = (status: BookingStatus, benefit: BookingBenefitDto | null) =>
  benefit !== null && benefit.cardsUsed === null && (status === 'confirmed_paid' || status === 'confirmed_unpaid')

// What is left to pay: while cards wait, the remainder at the declared cards, not the settlement's outstanding amount,
// which holds the whole price (benefit-cards design §2.5).
export const leftToPay = (status: BookingStatus, benefit: BookingBenefitDto | null, outstandingMinor: number) =>
  benefit !== null && benefitPending(status, benefit) ? benefit.remainderMinor : outstandingMinor
