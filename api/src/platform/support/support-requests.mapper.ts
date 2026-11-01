import { Injectable } from '@nestjs/common'

import { Prisma } from '../../../generated/prisma'
import { supportGrantState } from '../../auth/authorization/support-grant-state'
import { PublicWebConfigData } from '../../config/app-config.service'
import { centreLinkHost, webOriginOf } from '../../utils/web-origin.utils'
import { PlatformSupportRequestDto } from './support-requests.dto'

/** What `SupportRequestsService` reads of a request: its times and its centre's address. */
export const SUPPORT_REQUEST_SELECT = {
  id: true,
  reason: true,
  createdAt: true,
  approvedAt: true,
  validUntil: true,
  declinedAt: true,
  revokedAt: true,
  centre: { select: { id: true, slug: true, name: true, customDomain: true } },
} as const satisfies Prisma.SupportGrantSelect

export type SupportRequestModel = Prisma.SupportGrantGetPayload<{ select: typeof SUPPORT_REQUEST_SELECT }>

export interface SupportRequestExtra {
  now: Date
  publicWeb: PublicWebConfigData
  baseDomains: string[]
  env: string
}

@Injectable()
export class SupportRequestsMapper {
  mapSupportRequestToDto(request: SupportRequestModel, extra: SupportRequestExtra): PlatformSupportRequestDto {
    const { centre } = request
    return {
      id: request.id,
      centre: { id: centre.id, slug: centre.slug, name: centre.name },
      state: supportGrantState(request, extra.now),
      reason: request.reason,
      requestedAt: request.createdAt,
      validUntil: request.validUntil,
      centreUrl: webOriginOf(extra.publicWeb, centreLinkHost(centre, extra.baseDomains, extra.env)),
    }
  }

  mapArraySupportRequestToDto(
    requests: readonly SupportRequestModel[],
    extra: SupportRequestExtra,
  ): PlatformSupportRequestDto[] {
    return requests.map((request) => this.mapSupportRequestToDto(request, extra))
  }
}
