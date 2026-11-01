import type { WalletDto } from 'src/api/model'

// What "Zaplatit z kreditu" draws (§2.6), from the two figures the server gave; it checks this as `expectedMinor`.
export const debtDrawMinor = ({ availableMinor, debtMinor }: Pick<WalletDto, 'availableMinor' | 'debtMinor'>) =>
  Math.min(availableMinor, debtMinor)
