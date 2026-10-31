import { centreToday } from 'src/utils/localTime'

const MONTHS_OFFERED = 24
const MONTHS_IN_YEAR = 12
const MONTH_LENGTH = 'YYYY-MM'.length

export const visitsCsvPath = (month: string) => `/benefit-report/visits.csv?month=${month}`
export const visitsCsvFile = (month: string) => `benefit-visits-${month}.csv`

const monthAt = (index: number) => {
  const year = Math.floor(index / MONTHS_IN_YEAR)
  const month = index % MONTHS_IN_YEAR
  return `${String(year)}-${String(month + 1).padStart(2, '0')}`
}

// The months a report can be read for in the centre's calendar, newest first; the api refuses one after this month.
export const reportMonths = (timezone: string, now = new Date()) => {
  const [year = 0, month = 1] = centreToday(timezone, now).slice(0, MONTH_LENGTH).split('-').map(Number)
  const current = year * MONTHS_IN_YEAR + month - 1
  return Array.from({ length: MONTHS_OFFERED }, (_, back) => monthAt(current - back))
}
