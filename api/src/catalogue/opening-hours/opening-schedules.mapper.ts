import { Injectable } from '@nestjs/common'

import { OpeningHours, OpeningSchedule, Prisma } from '../../../generated/prisma'
import { toLocalDate } from '../availability/local-time'
import { OpeningDayDto, OpeningScheduleDto, SaveOpeningScheduleDto, WEEKDAYS } from './opening-schedules.dto'

export type OpeningScheduleWithHours = OpeningSchedule & { hours: OpeningHours[] }

interface OpeningHoursExtra {
  centreId: string
  scheduleId: string
  updatedBy: string
}

/** What the audit entry of a version records (design §4): its date, the deferral and the seven days. */
export interface OpeningScheduleAudit {
  validFrom: string
  usesCentreHours: boolean
  days: OpeningDayDto[]
}

const ISO_WEEKDAYS = Array.from({ length: WEEKDAYS }, (_, i) => i + 1)

@Injectable()
export class OpeningSchedulesMapper {
  mapOpeningScheduleToDto(schedule: OpeningScheduleWithHours): OpeningScheduleDto {
    return {
      id: schedule.id,
      resourceId: schedule.resourceId,
      validFrom: toLocalDate(schedule.validFrom),
      usesCentreHours: schedule.usesCentreHours,
      days: this.mapOpeningDaysToDto(schedule.hours),
    }
  }

  mapArrayOpeningScheduleToDto(schedules: OpeningScheduleWithHours[]): OpeningScheduleDto[] {
    return schedules.map((schedule) => this.mapOpeningScheduleToDto(schedule))
  }

  /** The seven weekdays, Monday first; a weekday without rows is closed (empty `ranges`). */
  mapOpeningDaysToDto(hours: OpeningHours[]): OpeningDayDto[] {
    return ISO_WEEKDAYS.map((weekday) => ({
      weekday,
      ranges: hours
        .filter((row) => row.weekday === weekday)
        .sort((a, b) => a.opensMinute - b.opensMinute)
        .map(({ opensMinute, closesMinute }) => ({ opensMinute, closesMinute })),
    }))
  }

  mapOpeningScheduleToAudit(schedule: OpeningScheduleWithHours): OpeningScheduleAudit {
    const { validFrom, usesCentreHours, days } = this.mapOpeningScheduleToDto(schedule)
    return { validFrom, usesCentreHours, days }
  }

  /** The request in the audit shape, its days in weekday order. */
  mapSaveOpeningScheduleToAudit(dto: SaveOpeningScheduleDto): OpeningScheduleAudit {
    const days = [...dto.days]
      .sort((a, b) => a.weekday - b.weekday)
      .map(({ weekday, ranges }) => ({
        weekday,
        ranges: ranges.map(({ opensMinute, closesMinute }) => ({ opensMinute, closesMinute })),
      }))
    return { validFrom: dto.validFrom, usesCentreHours: dto.usesCentreHours, days }
  }

  createOpeningHoursFromDto(
    dto: SaveOpeningScheduleDto,
    extra: OpeningHoursExtra,
  ): Prisma.OpeningHoursCreateManyInput[] {
    return dto.days.flatMap(({ weekday, ranges }) =>
      ranges.map(({ opensMinute, closesMinute }) => ({ ...extra, weekday, opensMinute, closesMinute })),
    )
  }
}
