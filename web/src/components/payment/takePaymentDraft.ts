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

// Untyped credit draws first, up to what the api says is there (G-KC5); the first other untyped field takes the rest.
export const tenderAmounts = (
  tenders: readonly DeskTender[],
  totalMinor: number,
  edits: readonly AmountEdit[],
  creditMinor: number,
): TenderAmount[] => {
  const typed = typedEdits(tenders, edits)
  const isTyped = (tender: DeskTender) => typed.some((edit) => edit.tender === tender)
  const rest = Math.max(0, totalMinor - typed.reduce((sum, { amountMinor }) => sum + amountMinor, 0))
  const drawMinor = tenders.includes('credit') && !isTyped('credit') ? Math.min(creditMinor, rest) : 0
  const restGoesTo = tenders.find((tender) => tender !== 'credit' && !isTyped(tender))
  return tenders.map((tender) => {
    const edit = typed.find((row) => row.tender === tender)
    if (edit) return { tender, amountMinor: edit.amountMinor }
    if (tender === 'credit') return { tender, amountMinor: drawMinor }
    return { tender, amountMinor: tender === restGoesTo ? rest - drawMinor : 0 }
  })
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
