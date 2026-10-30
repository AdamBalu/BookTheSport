import { Injectable } from '@nestjs/common'

import { OpeningException } from '../../../generated/prisma'
import { AvailabilityMapper } from '../availability/availability.mapper'
import { CentreDay, MinuteRange, OpeningExceptionKind } from '../availability/availability.types'
import { toLocalDate } from '../availability/local-time'
import { OpeningExceptionKindEnum } from './opening-exceptions.enum'
import { PublicOpeningHoursDto } from './public-opening-hours.dto'

const EXCEPTION_KINDS: Record<OpeningExceptionKind, OpeningExceptionKindEnum> = {
  public_holiday: OpeningExceptionKindEnum.PUBLIC_HOLIDAY,
  closed_day: OpeningExceptionKindEnum.CLOSED_DAY,
  changed_hours: OpeningExceptionKindEnum.CHANGED_HOURS,
}

type PublicExceptionRow = Pick<
  OpeningException,
  'kind' | 'dateFrom' | 'dateTo' | 'opensMinute' | 'closesMinute' | 'reason'
>

export interface PublicOpeningHoursExtra {
  week: { weekday: number; ranges: MinuteRange[] }[]
  exceptions: PublicExceptionRow[]
}

@Injectable()
export class PublicOpeningHoursMapper {
  constructor(private readonly availability: AvailabilityMapper) {}

  mapPublicOpeningHoursToDto(today: CentreDay, extra: PublicOpeningHoursExtra): PublicOpeningHoursDto {
    return {
      today: {
        date: today.date,
        ranges: today.ranges.map((range) => this.availability.mapInstantRangeToDto(range)),
        exception: today.exception
          ? { kind: EXCEPTION_KINDS[today.exception.kind], reason: today.exception.reason }
          : null,
      },
      week: extra.week.map(({ weekday, ranges }) => ({
        weekday,
        ranges: ranges.map(({ opensMinute, closesMinute }) => ({ opensMinute, closesMinute })),
      })),
      exceptions: extra.exceptions.map((row) => ({
        dateFrom: toLocalDate(row.dateFrom),
        dateTo: toLocalDate(row.dateTo),
        kind: EXCEPTION_KINDS[row.kind],
        reason: row.reason,
        range:
          row.opensMinute === null || row.closesMinute === null
            ? null
            : { opensMinute: row.opensMinute, closesMinute: row.closesMinute },
      })),
    }
  }
}
