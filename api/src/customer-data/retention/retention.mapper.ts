import { Injectable } from '@nestjs/common'

import { RetentionDto } from './retention.dto'

interface RetentionExtra {
  nextRunCount: number
}

@Injectable()
export class RetentionMapper {
  mapRetentionToDto(settings: { anonymiseAfterMonths: number }, extra: RetentionExtra): RetentionDto {
    return { anonymiseAfterMonths: settings.anonymiseAfterMonths, nextRunCount: extra.nextRunCount }
  }
}
