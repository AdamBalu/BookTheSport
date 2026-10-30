import { HttpStatus } from '@nestjs/common'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'

/** A yearly season as MMDD (design §2.2): a start after the end wraps the year, e.g. a winter bubble 1001–0430. */
export interface Season {
  startMmdd: number
  endMmdd: number
}

/** The season columns of a resource row: both null (all year) or both set (`catalogue_resource_season` CHECK). */
export interface SeasonColumns {
  seasonStartMmdd: number | null
  seasonEndMmdd: number | null
}

/** Days per month; 0229 is allowed and reads as 0228 in non-leap years (`isInSeason`). */
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

const isCalendarDay = (mmdd: number): boolean => {
  const days = DAYS_IN_MONTH[Math.floor(mmdd / 100) - 1]
  const day = mmdd % 100
  return Number.isInteger(mmdd) && days !== undefined && day >= 1 && day <= days
}

/**
 * 400 INVALID_SEASON unless both ends are calendar days (the DTO already bounds them to 101–1231) and differ: a season
 * that starts and ends on the same day is either one day or the whole year, so it is refused (review of T2).
 */
export function assertValidSeason(season: Season | null): void {
  if (season === null) return
  const { startMmdd, endMmdd } = season
  if (isCalendarDay(startMmdd) && isCalendarDay(endMmdd) && startMmdd !== endMmdd) return
  throw new AppException(
    HttpStatus.BAD_REQUEST,
    ErrorCodeEnum.INVALID_SEASON,
    'The season must start and end on two different calendar days.',
  )
}

export const seasonColumnsOf = (season: Season | null): SeasonColumns => ({
  seasonStartMmdd: season?.startMmdd ?? null,
  seasonEndMmdd: season?.endMmdd ?? null,
})

export const seasonOf = ({ seasonStartMmdd, seasonEndMmdd }: SeasonColumns): Season | null =>
  seasonStartMmdd === null || seasonEndMmdd === null ? null : { startMmdd: seasonStartMmdd, endMmdd: seasonEndMmdd }

/**
 * `ActivityDto.season` (design §4): the season every given (non-archived) resource shares, for the list caption; null
 * when there is none, when they differ, or when they are all year.
 */
export function commonSeason(resources: SeasonColumns[]): Season | null {
  const [first, ...rest] = resources
  if (!first) return null
  const same = rest.every(
    (resource) => resource.seasonStartMmdd === first.seasonStartMmdd && resource.seasonEndMmdd === first.seasonEndMmdd,
  )
  return same ? seasonOf(first) : null
}
