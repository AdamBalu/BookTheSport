import { useTranslation } from 'react-i18next'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { formatDate } from 'src/components/date/dateFormat'
import { dayjs } from 'src/components/date/dayjs'
import { wallClock } from 'src/utils/localTime'

import type { OpenItemDto } from 'src/api/model'

// "Poplatek · Kurt 1": a booking's charge or a fee, with the court where it has one.
export const useOpenItemText = () => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { timezone } = useCentre()
  return (item: OpenItemDto) => {
    const kind = t(`dailyPayments.open.kind.${item.kind}`)
    return {
      customer: item.customer.anonymised ? t('takePayment.anonymised') : item.customer.name,
      label: item.resourceName === null ? kind : `${kind} · ${item.resourceName}`,
      due: formatDate(dayjs(wallClock(item.dueAt, timezone).date), i18n.language),
      amount: money(item.outstandingMinor),
    }
  }
}
