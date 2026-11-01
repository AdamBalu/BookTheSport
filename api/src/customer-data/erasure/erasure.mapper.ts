import { Injectable } from '@nestjs/common'

import { CustomerErasurePreviewDto, ErasureCentreDto, ErasureResultDto } from './erasure.dto'
import { LoginOutcomeEnum } from './erasure.enum'
import { ErasurePreview } from './profile-erasure.service'

@Injectable()
export class ErasureMapper {
  /** The staff's preview: `hasLogin` is all it says of the login, so nothing tells of another centre (XC-3). */
  mapCustomerPreviewToDto(preview: ErasurePreview): CustomerErasurePreviewDto {
    return {
      upcomingBookings: preview.upcomingBookings,
      debtMinor: preview.debtMinor,
      creditMinor: preview.creditMinor,
      passMinor: preview.passMinor,
      currency: preview.currency,
      payoutAllowed: preview.payoutAllowed,
      blockers: preview.blockers,
      mergedProfiles: preview.mergedProfiles,
      hasLogin: preview.hasLogin,
    }
  }

  mapCentrePreviewToDto(preview: ErasurePreview, extra: { current: boolean }): ErasureCentreDto {
    return {
      centreName: preview.centreName,
      current: extra.current,
      upcomingBookings: preview.upcomingBookings,
      debtMinor: preview.debtMinor,
      creditMinor: preview.creditMinor,
      passMinor: preview.passMinor,
      currency: preview.currency,
      payoutAllowed: preview.payoutAllowed,
      blockers: preview.blockers,
    }
  }

  /** `pending`: the login is on its way out, and only the outcome `removed` can be. */
  mapResultToDto(loginOutcome: LoginOutcomeEnum, extra: { pending: boolean }): ErasureResultDto {
    return {
      loginRemoved: loginOutcome === LoginOutcomeEnum.REMOVED && !extra.pending,
      loginOutcome,
      pending: extra.pending,
    }
  }
}
