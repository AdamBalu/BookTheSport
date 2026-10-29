import { dateLocale, dayjs } from 'src/components/date/dayjs'
import { initials } from 'src/utils/initials'

import type { TFunction } from 'i18next'
import type { StaffMemberDto } from 'src/api/model'

// Names stay hidden until the first two-factor sign-in at this centre (T5, GDPR): the e-mail stands in for them.
export const staffName = ({ firstName, lastName, email }: StaffMemberDto) =>
  firstName && lastName ? `${firstName} ${lastName.charAt(0)}.` : email

export const staffInitials = ({ firstName, lastName, email }: StaffMemberDto) =>
  firstName && lastName ? initials(firstName, lastName) : email.charAt(0).toLocaleUpperCase()

const formatter = (language: string, timeZone: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(dateLocale(language), { ...options, timeZone })

// "Dnes 8:12", "Včera 21:40", "27. 10. 16:03" in the centre's time zone (mockup screen-admin-staff).
export const lastSignInLabel = (iso: string, timeZone: string, language: string, t: TFunction) => {
  const instant = new Date(iso)
  const time = formatter(language, timeZone, { hour: 'numeric', minute: '2-digit' }).format(instant)
  const day = dayjs(instant).tz(timeZone).startOf('day')
  const today = dayjs().tz(timeZone).startOf('day')
  if (day.isSame(today)) return t('staff.lastSignIn.today', { time })
  if (day.isSame(today.subtract(1, 'day'))) return t('staff.lastSignIn.yesterday', { time })
  return t('staff.lastSignIn.date', { date: shortDate(iso, timeZone, language), time })
}

export const shortDate = (iso: string, timeZone: string, language: string) =>
  formatter(language, timeZone, { day: 'numeric', month: 'numeric' }).format(new Date(iso))
