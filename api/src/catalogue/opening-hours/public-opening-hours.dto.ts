import { ApiProperty } from '@nestjs/swagger'

import { InstantRangeDto } from '../availability/availability.dto'
import { OpeningExceptionKindEnum } from './opening-exceptions.enum'
import { MinuteRangeDto, OpeningDayDto } from './opening-schedules.dto'

/** What makes today different from the week: the label the card shows (e.g. "Státní svátek"). */
export class PublicTodayExceptionDto {
  @ApiProperty({ enum: OpeningExceptionKindEnum, enumName: 'OpeningExceptionKind' })
  kind: OpeningExceptionKindEnum

  @ApiProperty()
  reason: string
}

/** Today at the centre. The web compares the instants with the clock for "Otevřeno", with no time-zone math. */
export class PublicOpeningTodayDto {
  @ApiProperty({ format: 'date' })
  date: string

  /** Empty: closed today. */
  @ApiProperty({ type: [InstantRangeDto] })
  ranges: InstantRangeDto[]

  @ApiProperty({ type: PublicTodayExceptionDto, nullable: true })
  exception: PublicTodayExceptionDto | null
}

/** A centre-level exception running today or still to come. */
export class PublicOpeningExceptionDto {
  @ApiProperty({ format: 'date' })
  dateFrom: string

  /** Inclusive. */
  @ApiProperty({ format: 'date' })
  dateTo: string

  @ApiProperty({ enum: OpeningExceptionKindEnum, enumName: 'OpeningExceptionKind' })
  kind: OpeningExceptionKindEnum

  @ApiProperty()
  reason: string

  /** null: closed all day. */
  @ApiProperty({ type: MinuteRangeDto, nullable: true })
  range: MinuteRangeDto | null
}

/** `GET /opening-hours/public`: the public home's hours card (design §4). Centre-level only: no resource data. */
export class PublicOpeningHoursDto {
  @ApiProperty({ type: PublicOpeningTodayDto })
  today: PublicOpeningTodayDto

  /** The weekly hours in force today, Monday first; [] when the centre has none (the web hides the card). */
  @ApiProperty({ type: [OpeningDayDto] })
  week: OpeningDayDto[]

  /** Ending today or later and starting within 90 days, by `dateFrom`, at most 10. */
  @ApiProperty({ type: [PublicOpeningExceptionDto] })
  exceptions: PublicOpeningExceptionDto[]
}
