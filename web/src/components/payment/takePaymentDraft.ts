import { moneyInput } from 'src/utils/money'

import type { DeskDueItemDto, DeskTender, RecordPaymentItemDto } from 'src/api/model'

// An amount field that was typed in, in the order they were typed.
export type AmountEdit = { tender: DeskTender; text: string; amountMinor: number }

type TenderAmount = { tender: DeskTender; amountMinor: number }

export const dueKey = ({ duePartId, bookingId }: DeskDueItemDto) => `${duePartId}|${bookingId ?? ''}`

export const sumDue = (items: readonly DeskDueItemDto[]) => items.reduce((sum, item) => sum + item.outstandingMinor, 0)

// What still counts as typed: one picked field always stays free to take the rest, so the fields add up as they are
// drawn, and the one typed longest ago gives way. A method alone may be part of the sum, the rest stays outstanding.
export const typedEdits = (tenders: readonly DeskTender[], edits: readonly AmountEdit[]) =>
  edits.filter(({ tender }) => tenders.includes(tender)).slice(-Math.max(1, tenders.length - 1))

// What the api says a tender can draw: the credit's balance, a checked voucher's available sum.
type DrawCaps = { credit: number; voucher: number }

const isDraw = (tender: DeskTender): tender is keyof DrawCaps => tender === 'credit' || tender === 'voucher'

// Untyped credit draws first, then an untyped voucher, each up to its cap (G-KC5, G-V10); the first other untyped field
// takes the rest.
export const tenderAmounts = (
  tenders: readonly DeskTender[],
  totalMinor: number,
  edits: readonly AmountEdit[],
  caps: DrawCaps,
): TenderAmount[] => {
  const typed = typedEdits(tenders, edits)
  const isTyped = (tender: DeskTender) => typed.some((edit) => edit.tender === tender)
  const rest = Math.max(0, totalMinor - typed.reduce((sum, { amountMinor }) => sum + amountMinor, 0))
  const creditDraw = tenders.includes('credit') && !isTyped('credit') ? Math.min(caps.credit, rest) : 0
  const voucherDraw = tenders.includes('voucher') && !isTyped('voucher') ? Math.min(caps.voucher, rest - creditDraw) : 0
  const restGoesTo = tenders.find((tender) => !isDraw(tender) && !isTyped(tender))
  return tenders.map((tender) => {
    const edit = typed.find((row) => row.tender === tender)
    if (edit) return { tender, amountMinor: edit.amountMinor }
    if (tender === 'credit') return { tender, amountMinor: creditDraw }
    if (tender === 'voucher') return { tender, amountMinor: voucherDraw }
    return { tender, amountMinor: tender === restGoesTo ? rest - creditDraw - voucherDraw : 0 }
  })
}

// What an amount field shows: what was typed, or the api's figure for the sum (a rounded one reads rounded).
export const amountText = (
  tender: DeskTender,
  typed: readonly AmountEdit[],
  amounts: readonly TenderAmount[],
  previewedMinor: number | undefined,
  language: string,
) => {
  const edit = typed.find((row) => row.tender === tender)
  if (edit) return edit.text
  const amountMinor = amounts.find((row) => row.tender === tender)?.amountMinor ?? 0
  return amountMinor === 0 ? '' : moneyInput(previewedMinor ?? amountMinor, language)
}

// A part of the sum pays the items from the top; the rest stays outstanding.
export const allocateItems = (items: readonly DeskDueItemDto[], amountMinor: number): RecordPaymentItemDto[] => {
  let left = amountMinor
  return items.flatMap((item) => {
    const taken = Math.min(left, item.outstandingMinor)
    left -= taken
    return taken > 0 ? [{ duePartId: item.duePartId, bookingId: item.bookingId, amountMinor: taken }] : []
  })
}
