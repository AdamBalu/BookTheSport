import { useTranslation } from 'react-i18next'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { formatCourtNames } from 'src/utils/bookingFormat'
import { formatMinute, wallClock } from 'src/utils/localTime'

import type { DailyItemDto, DailyRowDto } from 'src/api/model'

// A row's facts in the viewer's language; every figure is the server's.
export const useDailyRowText = () => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { timezone } = useCentre()
  const itemText = ({ kind, names, withFee }: DailyItemDto) => {
    const courts = formatCourtNames(names, i18n.language)
    const text = kind === 'product' ? names.join(', ') : t(`dailyPayments.item.${kind}`, { courts }).trimEnd()
    return withFee ? t('dailyPayments.item.withFee', { item: text }) : text
  }
  return (row: DailyRowDto) => {
    const item = itemText(row.item)
    return {
      time: formatMinute(wallClock(row.at, timezone).minute),
      customer: row.customer.anonymised ? t('takePayment.anonymised') : row.customer.name,
      item: row.kind === 'refund' ? t('dailyPayments.item.refund', { item }) : item,
      plainItem: item,
      method: t(`dailyPayments.method.${row.method}`),
      staff: row.staffName,
      // The mockup's minus sign: Intl writes a hyphen in Czech.
      amount: row.amountMinor < 0 ? `\u2212${money(-row.amountMinor)}` : money(row.amountMinor),
    }
  }
}
