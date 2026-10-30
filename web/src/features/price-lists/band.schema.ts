import { z } from 'zod'

import { formatMinute, parseMinute } from 'src/utils/localTime'

import type { RowValues } from './priceList.schema'

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const
// Bands and surcharge windows are whole quarter-hours (api T4).
const QUARTER_HOUR = 15

type Days = Pick<RowValues, 'weekdays' | 'publicHoliday'>
type Band = Days & Pick<RowValues, 'startMinute' | 'endMinute'>

export const daySetKey = ({ weekdays, publicHoliday }: Days) => `${weekdays.join(',')}|${String(publicHoliday)}`

const shareADay = (a: Days, b: Days) =>
  (a.publicHoliday && b.publicHoliday) || a.weekdays.some((day) => b.weekdays.includes(day))

const bandsOverlap = (a: Band, b: Band) => shareADay(a, b) && a.startMinute < b.endMinute && b.startMinute < a.endMinute

export const quarterMinute = (text: string) => {
  const minute = parseMinute(text)
  return minute !== null && minute % QUARTER_HOUR === 0 ? minute : null
}

export const timeText = (minute: number | null) => (minute === null ? '' : formatMinute(minute))

// The day chips, "Od" and "Do" of a band or a surcharge window: one day at least, whole quarter-hours, the end
// after the start.
export const windowSchema = z
  .object({ weekdays: z.array(z.number()), publicHoliday: z.boolean(), from: z.string(), to: z.string() })
  .superRefine((values, context) => {
    if (values.weekdays.length === 0 && !values.publicHoliday) {
      context.addIssue({ code: 'custom', path: ['weekdays'], message: 'priceLists.band.daysRequired' })
    }
    const from = quarterMinute(values.from)
    const to = quarterMinute(values.to)
    if (from === null) context.addIssue({ code: 'custom', path: ['from'], message: 'priceLists.band.timeInvalid' })
    if (to === null) context.addIssue({ code: 'custom', path: ['to'], message: 'priceLists.band.timeInvalid' })
    if (from !== null && to !== null && to <= from) {
      context.addIssue({ code: 'custom', path: ['to'], message: 'priceLists.band.endBeforeStart' })
    }
  })

// The band dialog (G4) checks its band against the list's other rows: bands never overlap on a shared day.
export const bandSchema = (others: readonly Band[]) =>
  windowSchema.safeExtend({ daySet: z.string() }).superRefine((values, context) => {
    const startMinute = quarterMinute(values.from)
    const endMinute = quarterMinute(values.to)
    if (startMinute === null || endMinute === null || endMinute <= startMinute) return
    const band = { ...values, startMinute, endMinute }
    if (others.some((other) => bandsOverlap(band, other))) {
      context.addIssue({ code: 'custom', path: ['to'], message: 'priceLists.band.overlap' })
    }
  })
export type BandValues = z.input<ReturnType<typeof bandSchema>>
