import { Injectable } from '@nestjs/common'

import { CustomerErasurePreviewDto } from './erasure.dto'
import { ErasurePreview } from './profile-erasure.service'

@Injectable()
export class ErasureMapper {
  /** The staff's preview: `hasLogin` is all it says of the login, so nothing tells of another centre (XC-3). */
  mapCustomerPreviewToDto(preview: ErasurePreview): CustomerErasurePreviewDto {
    return {
      upcomingBookings: preview.upcomingBookings,
      debtMinor: preview.debtMinor,
      currency: preview.currency,
      blockers: preview.blockers,
      mergedProfiles: preview.mergedProfiles,
      hasLogin: preview.hasLogin,
    }
  }
}
