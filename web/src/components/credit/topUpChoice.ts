import { MINOR_PER_MAJOR } from 'src/utils/money'

import type { CreditTopUpOptionsDto } from 'src/api/model'

export type TopUpChoice = { presetMinor: number | null; customText: string }

// The chip drawn pressed (G-KC1, G-KC5): the upper middle of the centre's amounts, the third of four.
export const initialTopUpChoice = ({ presetsMinor }: CreditTopUpOptionsDto): TopUpChoice => ({
  presetMinor: presetsMinor[Math.floor(presetsMinor.length / 2)] ?? null,
  customText: '',
})

export const customMinor = ({ customText }: TopUpChoice) =>
  customText === '' ? null : Number(customText) * MINOR_PER_MAJOR

export const customInRange = (minor: number, { custom }: CreditTopUpOptionsDto) =>
  custom !== null && minor >= custom.minMinor && minor <= custom.maxMinor

// What the choice would top up, or null while it is nothing the centre takes. The server decides again on the request.
export const topUpAmount = (choice: TopUpChoice, options: CreditTopUpOptionsDto) => {
  const minor = customMinor(choice)
  if (minor === null) return choice.presetMinor
  return customInRange(minor, options) ? minor : null
}
