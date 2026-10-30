import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { formatBookingDay } from 'src/utils/bookingFormat'
import { formatMinute, wallClock } from 'src/utils/localTime'
import { formatPercent } from 'src/utils/percent'

import type { FeeKind, TimeUnit } from 'src/api/model'

// How my bookings write days, windows, instants, fees and durations: in the centre's calendar and zone, "Dnes · …"
// for its today. `now` is the page's opening moment, so a page never changes under the reader.
export const useBookingCopy = () => {
  const { t, i18n } = useTranslation()
  const { timezone } = useCentre()
  const money = useMoney()
  const [now] = useState(() => Date.now())
  const today = wallClock(now, timezone).date
  const day = (date: string) => {
    const text = formatBookingDay(date, i18n.language)
    return date === today ? t('myBookings.today', { day: text }) : text
  }
  return {
    now,
    money,
    day,
    window: (startMinute: number, endMinute: number) => `${formatMinute(startMinute)}–${formatMinute(endMinute)}`,
    when: (date: string, startMinute: number, endMinute: number) =>
      `${day(date)} · ${formatMinute(startMinute)}–${formatMinute(endMinute)}`,
    instant: (iso: string) => {
      const clock = wallClock(iso, timezone)
      return `${formatBookingDay(clock.date, i18n.language)} ${formatMinute(clock.minute)}`
    },
    fee: (feeKind: FeeKind, feeValue: number) =>
      feeKind === 'percent' ? formatPercent(feeValue, i18n.language) : money(feeValue),
    duration: ({ unit, count }: { unit: TimeUnit; count: number }) => t(`bookingRules.unit.${unit}`, { count }),
    courts: (names: string[]) => new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(names),
  }
}
