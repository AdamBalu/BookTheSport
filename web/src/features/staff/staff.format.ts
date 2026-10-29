import { dateLocale } from 'src/components/date/dayjs'
import { initials } from 'src/utils/initials'
import { shortName } from 'src/utils/shortName'

import type { TFunction } from 'i18next'
import type { StaffMemberDto } from 'src/api/model'

// Names stay hidden until the first two-factor sign-in at this centre (T5, GDPR): the e-mail stands in for them.
export const staffName = ({ firstName, lastName, email }: StaffMemberDto) => shortName(firstName, lastName, email)

export const staffInitials = ({ firstName, lastName, email }: StaffMemberDto) =>
  firstName && lastName ? initials(firstName, lastName) : email.charAt(0).toLocaleUpperCase()

const formatter = (language: string, timeZone: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(dateLocale(language), { ...options, timeZone })

// The wall-clock date in a time zone as YYYY-MM-DD (en-CA formats it that way), so a DST day stays one day.
const calendarDate = (instant: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant)

const previousDate = (isoDate: string) => {
  const [year = 0, month = 1, day = 1] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10)
}

// "Dnes 8:12", "Včera 21:40", "27. 10. 16:03" in the centre's time zone (mockup screen-admin-staff).
export const lastSignInLabel = (iso: string, timeZone: string, language: string, t: TFunction) => {
  const instant = new Date(iso)
  const time = formatter(language, timeZone, { hour: 'numeric', minute: '2-digit' }).format(instant)
  const day = calendarDate(instant, timeZone)
  const today = calendarDate(new Date(), timeZone)
  if (day === today) return t('staff.lastSignIn.today', { time })
  if (day === previousDate(today)) return t('staff.lastSignIn.yesterday', { time })
  return t('staff.lastSignIn.date', { date: shortDate(iso, timeZone, language), time })
}

export const shortDate = (iso: string, timeZone: string, language: string) =>
  formatter(language, timeZone, { day: 'numeric', month: 'numeric' }).format(new Date(iso))
