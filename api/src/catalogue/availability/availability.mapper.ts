import { Injectable } from '@nestjs/common'

import { ClosureReasonKindEnum } from '../closures/resource-closures.enum'
import { AvailabilityDto, InstantRangeDto } from './availability.dto'
import { ClosureReasonKind, InstantRange, LocalDate, ResourceDayAvailability } from './availability.types'

const CLOSURE_REASONS: Record<ClosureReasonKind, ClosureReasonKindEnum> = {
  repair: ClosureReasonKindEnum.REPAIR,
  tournament: ClosureReasonKindEnum.TOURNAMENT,
  other: ClosureReasonKindEnum.OTHER,
}

export interface AvailabilityExtra {
  timezone: string
  /** Every date of the query, so a date without eligible resources is still listed. */
  dates: LocalDate[]
}

@Injectable()
export class AvailabilityMapper {
  mapInstantRangeToDto({ startsAt, endsAt }: InstantRange): InstantRangeDto {
    return { startsAt, endsAt }
  }

  mapAvailabilityToDto(rows: ResourceDayAvailability[], extra: AvailabilityExtra): AvailabilityDto {
    return {
      timezone: extra.timezone,
      days: extra.dates.map((date) => ({
        date,
        resources: rows
          .filter((row) => row.date === date)
          .map((row) => ({
            resourceId: row.resourceId,
            inSeason: row.inSeason,
            open: row.open.map((range) => this.mapInstantRangeToDto(range)),
            closures: row.closures.map((closure) => ({
              closureId: closure.closureId,
              startsAt: closure.startsAt,
              endsAt: closure.endsAt,
              reasonKind: CLOSURE_REASONS[closure.reasonKind],
            })),
            bookable: row.bookable.map((range) => this.mapInstantRangeToDto(range)),
          })),
      })),
    }
  }
}
