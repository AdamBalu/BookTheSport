import dayjs from 'dayjs'
import timezone from 'dayjs/plugin/timezone'
import utc from 'dayjs/plugin/utc'

import 'dayjs/locale/cs'
import 'dayjs/locale/en-gb'

dayjs.extend(utc)
dayjs.extend(timezone)

// European calendar conventions for the English UI too: Monday-first weeks, day/month/year dates.
export const dateLocale = (language: string) => (language === 'en' ? 'en-gb' : language)

export type { Dayjs } from 'dayjs'
export { dayjs }
