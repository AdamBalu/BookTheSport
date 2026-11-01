import type { MyPaymentDto } from 'src/api/model'

// All of it is going back as surplus: "returned", and not because it came late.
export const isWholeSurplus = ({ outcome, refunds }: Pick<MyPaymentDto, 'outcome' | 'refunds'>) =>
  outcome === 'returned' && refunds.length > 0 && refunds.every(({ reason }) => reason === 'surplus')
