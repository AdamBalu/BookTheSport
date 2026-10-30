import { z } from 'zod'

import { openingSchedulesSaveBodyDaysItemRangesItemOpensMinuteMax } from 'src/api/zod/opening-hours/opening-hours.zod'
import { formatMinute, parseMinute } from 'src/utils/localTime'

import type { MinuteRangeDto } from 'src/api/model'

// One day's hours as typed: open or closed, and the two times as text ("7:00", "24:00").
export const hoursSchema = z.object({ open: z.boolean(), opens: z.string(), closes: z.string() })
export type HoursValues = z.infer<typeof hoursSchema>

const CLOSED: HoursValues = { open: false, opens: '', closes: '' }

// The message key for hours that cannot be saved; closed hours always can.
export const hoursProblem = ({ open, opens, closes }: HoursValues) => {
  if (!open) return null
  const from = parseMinute(opens)
  const to = parseMinute(closes)
  if (from === null || to === null || from > openingSchedulesSaveBodyDaysItemRangesItemOpensMinuteMax) {
    return 'openingHours.validation.time'
  }
  return from < to ? null : 'openingHours.validation.order'
}

export const toHoursValues = (range: MinuteRangeDto | null | undefined): HoursValues =>
  range ? { open: true, opens: formatMinute(range.opensMinute), closes: formatMinute(range.closesMinute) } : CLOSED

// Only called on hours that passed hoursProblem.
export const toRange = ({ opens, closes }: HoursValues): MinuteRangeDto => ({
  opensMinute: parseMinute(opens) ?? 0,
  closesMinute: parseMinute(closes) ?? 0,
})
