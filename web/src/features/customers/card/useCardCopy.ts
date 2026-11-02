import { useTranslation } from 'react-i18next'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { formatBookingDay } from 'src/utils/bookingFormat'
import { centreToday, formatLocalDate, wallClock } from 'src/utils/localTime'
import { formatPercent } from 'src/utils/percent'
import { shortStaffName } from 'src/utils/shortName'

import type { DebtItemDto } from 'src/api/model'

const SEPARATOR = ' · '

// How the card writes days, dates, instants, money and staff names: in the centre's calendar and zone, "Dnes" for its
// today.
export const useCardCopy = () => {
  const { t, i18n } = useTranslation()
  const { timezone } = useCentre()
  const money = useMoney()
  const today = centreToday(timezone)
  const date = (day: string) => formatLocalDate(day, i18n.language, true)
  const instantDay = (iso: string) => wallClock(iso, timezone).date
  return {
    t,
    money,
    today,
    date,
    instantDate: (iso: string) => date(instantDay(iso)),
    instantShortDate: (iso: string) => formatLocalDate(instantDay(iso), i18n.language),
    day: (day: string) => (day === today ? t('customerCard.today') : formatBookingDay(day, i18n.language)),
    staff: (name: string | null) => (name === null ? null : shortStaffName(name)),
    join: (...parts: (string | null | false)[]) => parts.filter(Boolean).join(SEPARATOR),
    debtTitle: (item: DebtItemDto) => {
      if (item.label) return item.label
      const rate = item.feeRateBp === null ? null : formatPercent(item.feeRateBp, i18n.language)
      return rate === null
        ? t(`customerCard.debt.kind.${item.kind}`)
        : t(`customerCard.debt.rate.${item.kind}`, { rate })
    },
  }
}
