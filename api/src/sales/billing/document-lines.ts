import { vatBreakdown } from '../../pricing/engine/money'
import type { VatAmount } from '../../pricing/engine/pricing.types'

/*
 * What a document prints for a sum of money (payments design §2.13): pro rata over the lines of what it settled, largest
 * remainder, so the lines add up to the sum exactly. VAT per rate from the gross, ADR-0046's one rule. A non-payer prints
 * no VAT, and a rate of 0 no row. Every position on content is unverified law (§17), so a snapshot records the template version. Pure.
 */

/** A part of the money: of one booking's charge, or of its fee. */
export interface DocumentPart {
  purpose: 'charge' | 'fee'
  bookingId: string | null
  amountMinor: number
}

/** An order line the part may have settled: of a charge the booking's current price lines, of a fee its fee line. */
export interface SourceLine {
  purpose: 'charge' | 'fee'
  bookingId: string | null
  kind: string
  label: string | null
  amountMinor: number
  vatRateBp: number
}

export interface DocumentLine extends Omit<SourceLine, 'vatRateBp'> {
  /** Null for a centre that is not a VAT payer. */
  vatRateBp: number | null
}

/** A part with no line behind it (an imported or a planted sum) prints as one line, with no rate to go by. */
const NO_LINE_KIND = { charge: 'court_time', fee: 'cancellation_fee' } as const
const NO_LINE_RATE_BP = 0

/** `amountMinor` over the weights, proportionally, the rounding left over going to the largest fractions. */
function largestRemainder(amountMinor: number, weights: readonly number[]): number[] {
  const whole = weights.reduce((sum, weight) => sum + weight, 0)
  const shares = weights.map((weight, index) => {
    const exact = amountMinor * weight
    const share = Math.floor(exact / whole)
    return { index, share, remainder: exact - share * whole }
  })
  let left = amountMinor - shares.reduce((sum, { share }) => sum + share, 0)
  for (const entry of [...shares].sort((a, b) => b.remainder - a.remainder || a.index - b.index)) {
    if (left === 0) break
    entry.share += 1
    left -= 1
  }
  return shares.map(({ share }) => share)
}

const sameKey = (a: DocumentPart, b: DocumentPart | SourceLine): boolean =>
  a.purpose === b.purpose && a.bookingId === b.bookingId

/** The parts of one booking's charge or fee as one sum, first seen first. */
function foldedParts(parts: readonly DocumentPart[]): DocumentPart[] {
  const folded: DocumentPart[] = []
  for (const part of parts) {
    const same = folded.find((candidate) => sameKey(candidate, part))
    if (same) same.amountMinor += part.amountMinor
    else folded.push({ ...part })
  }
  return folded
}

function linesOfPart(part: DocumentPart, lines: readonly SourceLine[]): SourceLine[] {
  const sources = lines.filter((line) => sameKey(part, line) && line.amountMinor !== 0)
  const whole = sources.reduce((sum, line) => sum + line.amountMinor, 0)
  if (whole <= 0) {
    return [
      {
        purpose: part.purpose,
        bookingId: part.bookingId,
        kind: NO_LINE_KIND[part.purpose],
        label: null,
        amountMinor: part.amountMinor,
        vatRateBp: NO_LINE_RATE_BP,
      },
    ]
  }
  const shares = largestRemainder(
    part.amountMinor,
    sources.map((line) => line.amountMinor),
  )
  return sources.flatMap((line, index) => {
    const amountMinor = shares[index] ?? 0
    return amountMinor === 0 ? [] : [{ ...line, amountMinor }]
  })
}

export function documentLines(
  parts: readonly DocumentPart[],
  lines: readonly SourceLine[],
  vatPayer: boolean,
): { lines: DocumentLine[]; vatBreakdown: VatAmount[] } {
  const printed = foldedParts(parts).flatMap((part) => linesOfPart(part, lines))
  if (!vatPayer) return { lines: printed.map((line) => ({ ...line, vatRateBp: null })), vatBreakdown: [] }
  return { lines: printed, vatBreakdown: vatBreakdown(printed).filter((row) => row.rateBp > 0) }
}
