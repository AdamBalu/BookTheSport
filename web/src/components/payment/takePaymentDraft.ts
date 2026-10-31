import type { DeskDueItemDto, DeskTender, RecordPaymentItemDto } from 'src/api/model'

// The amount field typed last. The one other field takes the rest of the sum, so the two add up as they are drawn.
export type AmountEdit = { tender: DeskTender; text: string; amountMinor: number }

type TenderAmount = { tender: DeskTender; amountMinor: number }

export const dueKey = ({ duePartId, bookingId }: DeskDueItemDto) => `${duePartId}|${bookingId ?? ''}`

export const sumDue = (items: readonly DeskDueItemDto[]) => items.reduce((sum, item) => sum + item.outstandingMinor, 0)

export const tenderAmounts = (
  tenders: readonly DeskTender[],
  totalMinor: number,
  edit: AmountEdit | null,
): TenderAmount[] => {
  const typed = edit !== null && tenders.includes(edit.tender) ? edit : null
  const restGoesTo = typed === null ? tenders[0] : tenders.find((tender) => tender !== typed.tender)
  const rest = Math.max(0, totalMinor - (typed?.amountMinor ?? 0))
  return tenders.map((tender) => {
    if (tender === typed?.tender) return { tender, amountMinor: typed.amountMinor }
    return { tender, amountMinor: tender === restGoesTo ? rest : 0 }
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
