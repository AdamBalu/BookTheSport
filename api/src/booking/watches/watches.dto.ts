import { ApiProperty } from '@nestjs/swagger'
import { IsEnum, IsUUID } from 'class-validator'

import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { WatchPartEnum } from '../availability/booking-availability.enum'

/** `PUT /booking/watches` (BKG-16): one live watch per activity and date; a second save changes its part. */
export class SaveWatchDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string

  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  date: string

  @ApiProperty({ enum: WatchPartEnum, enumName: 'WatchPart' })
  @IsEnum(WatchPartEnum)
  part: WatchPartEnum
}
