import type { CheckInViewDto } from 'src/api/model'

// G-B9: cards were confirmed and money is left to collect, so the result stays until the desk has read it.
export const leavesCardRemainder = ({ status, benefitCards }: CheckInViewDto) =>
  status === 'checked_in' && benefitCards.some((entry) => entry.cardsUsed !== null && entry.outstandingMinor > 0)
