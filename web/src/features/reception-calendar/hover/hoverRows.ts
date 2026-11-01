import { benefitPending } from 'src/components/booking-fees/benefitState'

import type { TFunction } from 'i18next'
import type { BookingHoverDto } from 'src/api/model'

type HoverRow = { key: string; label: string; value: string }

const benefitValue = (summary: BookingHoverDto, t: TFunction, money: (minor: number) => string) => {
  const { benefit, status } = summary
  if (benefit === null) return null
  if (benefitPending(status, benefit))
    return t('receptionCalendar.hover.benefit.pending', { count: benefit.cardsDeclared })
  if (status === 'no_show') return t('receptionCalendar.hover.benefit.noShow', { count: benefit.cardsDeclared })
  if (benefit.cardsUsed === null) return null
  const amount = money(benefit.coveredMinor)
  return benefit.cardsDeclared > 0 && benefit.cardsUsed <= benefit.cardsDeclared
    ? t('receptionCalendar.hover.benefit.used', { used: benefit.cardsUsed, declared: benefit.cardsDeclared, amount })
    : t('receptionCalendar.hover.benefit.usedOnly', { used: benefit.cardsUsed, amount })
}

// §7.3 seam: rows later cards add to the hover card (credit, a pass), each a label and its value from the summary, above
// the money (G-B13).
export const hoverRows = (
  summary: BookingHoverDto,
  t: TFunction,
  money: (minor: number) => string,
): readonly HoverRow[] => {
  const value = benefitValue(summary, t, money)
  return [
    ...(summary.benefit && value !== null ? [{ key: 'benefit', label: summary.benefit.providerName, value }] : []),
    ...(summary.passUse
      ? [
          {
            key: 'pass',
            label: t('takePayment.pass.title'),
            value: t('holdings.uses', { count: summary.passUse.uses }),
          },
        ]
      : []),
  ]
}
