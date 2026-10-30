import { Injectable } from '@nestjs/common'

import { BookingWatch, Prisma, WatchPart } from '../../../generated/prisma'
import { fromLocalDate } from '../../catalogue/availability/local-time'
import { WatchDto } from '../availability/booking-availability.dto'
import { WatchPartEnum } from '../availability/booking-availability.enum'
import { BookingAvailabilityMapper } from '../availability/booking-availability.mapper'
import { SaveWatchDto } from './watches.dto'

const PARTS: Record<WatchPartEnum, WatchPart> = {
  [WatchPartEnum.ALL_DAY]: WatchPart.all_day,
  [WatchPartEnum.AFTERNOON]: WatchPart.afternoon,
  [WatchPartEnum.EVENING]: WatchPart.evening,
}

export interface WatchExtra {
  centreId: string
  customerProfileId: string
  updatedBy: string
}

@Injectable()
export class WatchesMapper {
  constructor(private readonly availability: BookingAvailabilityMapper) {}

  /** The same answer as the day's `me.watch` (one mapping, the picker's). */
  mapWatchToDto(watch: BookingWatch): WatchDto {
    return this.availability.mapWatchToDto(watch)
  }

  createWatchFromDto(dto: SaveWatchDto, extra: WatchExtra): Prisma.BookingWatchUncheckedCreateInput {
    return {
      centreId: extra.centreId,
      customerProfileId: extra.customerProfileId,
      activityId: dto.activityId,
      date: fromLocalDate(dto.date),
      part: PARTS[dto.part],
      updatedBy: extra.updatedBy,
    }
  }

  partOf(dto: SaveWatchDto): WatchPart {
    return PARTS[dto.part]
  }
}
