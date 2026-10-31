import { useTranslation } from 'react-i18next'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { formatBookingDay } from 'src/utils/bookingFormat'
import { formatLocalDate, formatMinute, wallClock } from 'src/utils/localTime'
import { shortStaffName } from 'src/utils/shortName'

import type { CheckedInDto, CheckInViewDto } from 'src/api/model'

// How a check-in result writes its times: in the centre's zone, the day only when it is not the server's today (G-K7).
export const useCheckInCopy = () => {
  const { t, i18n } = useTranslation()
  const { timezone } = useCentre()
  const money = useMoney()
  const date = (day: string) => formatLocalDate(day, i18n.language, true)

  const place = ({ booking, serverNow }: CheckInViewDto) => {
    const time = formatMinute(booking.startMinute)
    const today = wallClock(serverNow, timezone).date === booking.date
    return today
      ? t('checkIn.panel.place', { time, resource: booking.resourceName })
      : t('checkIn.panel.placeDay', {
          day: formatBookingDay(booking.date, i18n.language),
          time,
          resource: booking.resourceName,
        })
  }

  const instant = (iso: string, serverNow: string) => {
    const clock = wallClock(iso, timezone)
    const time = formatMinute(clock.minute)
    return clock.date === wallClock(serverNow, timezone).date
      ? time
      : `${formatLocalDate(clock.date, i18n.language)} ${time}`
  }

  return {
    t,
    money,
    date,
    place,
    // "18:02 · Petra K.", "17:56 · samoobslužně".
    checkedInLine: (checkedIn: CheckedInDto, serverNow: string) => ({
      when: instant(checkedIn.at, serverNow),
      who:
        checkedIn.method === 'self_service'
          ? t('checkIn.line.self')
          : checkedIn.byName
            ? shortStaffName(checkedIn.byName)
            : t('checkIn.line.desk'),
    }),
    opensAt: (opensAt: string, serverNow: string) => {
      const clock = wallClock(opensAt, timezone)
      const time = formatMinute(clock.minute)
      return clock.date === wallClock(serverNow, timezone).date
        ? t('checkIn.panel.opensAt', { time })
        : t('checkIn.panel.opensAtDay', { date: formatLocalDate(clock.date, i18n.language), time })
    },
  }
}
