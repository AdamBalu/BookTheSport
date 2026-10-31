import { Injectable } from '@nestjs/common'

import { CheckInKiosk } from '../../../generated/prisma'
import { KioskDto } from './kiosk.dto'

export interface KioskExtra {
  /** The names of the staff who paired the kiosks, by `StaffMember` id. */
  staffNames: ReadonlyMap<string, string | null>
}

/** Converts a kiosk row to its DTO: never its hash (check-in design §4.2). */
@Injectable()
export class KioskMapper {
  toDto(row: CheckInKiosk, extra: KioskExtra): KioskDto {
    return {
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      createdByName: extra.staffNames.get(row.createdByStaffId) ?? null,
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    }
  }
}
