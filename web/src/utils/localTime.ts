const MMDD_MONTH = 100
// 29 February is a valid season day; it reads as 28 February in a non-leap year.
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const DAY_MONTH_PATTERN = /^(\d{1,2})\s*[./]\s*(\d{1,2})\s*\.?$/

// "1. 5." for a season day stored as MMDD (501).
export const formatMmdd = (mmdd: number) => `${String(mmdd % MMDD_MONTH)}. ${String(Math.floor(mmdd / MMDD_MONTH))}.`

// "1. 5.", "1.5" or "1/5" as MMDD; null when it is not a day of the year.
export const parseMmdd = (text: string) => {
  const match = DAY_MONTH_PATTERN.exec(text.trim())
  if (!match) return null
  const day = Number(match[1])
  const month = Number(match[2])
  const days = DAYS_IN_MONTH[month - 1]
  return days !== undefined && day >= 1 && day <= days ? month * MMDD_MONTH + day : null
}
