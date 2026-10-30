import { toHoursValues, toRange } from './hours.schema'

import type { ScheduleValues } from './schedule.schema'
import type { OpeningScheduleDto, SaveOpeningScheduleDto } from 'src/api/model'

// ISO weekdays, Monday = 1 (the api's OpeningDayDto.weekday).
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const

export const weekOf = (schedule: OpeningScheduleDto | null) =>
  WEEKDAYS.map((weekday) => toHoursValues(schedule?.days.find((day) => day.weekday === weekday)?.ranges[0]))

// A court without a version of its own, or one that uses the centre's hours, follows the centre; switching its own
// hours on starts from the centre's week.
const followsCentre = (resourceId: string | null, schedule: OpeningScheduleDto | null) =>
  resourceId !== null && (schedule === null || schedule.usesCentreHours)

export const toScheduleValues = (
  resourceId: string | null,
  schedule: OpeningScheduleDto | null,
  centre: OpeningScheduleDto | null,
  validFrom: string,
): ScheduleValues => {
  const follows = followsCentre(resourceId, schedule)
  return { resourceId, validFrom, ownHours: !follows, days: weekOf(follows ? centre : schedule) }
}

export const scheduleBody = ({ resourceId, validFrom, ownHours, days }: ScheduleValues): SaveOpeningScheduleDto => ({
  resourceId,
  validFrom,
  usesCentreHours: resourceId !== null && !ownHours,
  days: days.map((day, index) => ({
    weekday: index + 1,
    ranges: ownHours && day.open ? [toRange(day)] : [],
  })),
})
