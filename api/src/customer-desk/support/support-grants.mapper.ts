import { Injectable } from '@nestjs/common'

import { Prisma } from '../../../generated/prisma'
import { supportGrantState } from '../../auth/authorization/support-grant-state'
import { SupportGrantDto } from './support-grants.dto'

const NAME_SELECT = { firstName: true, lastName: true } as const satisfies Prisma.UserAccountSelect

/** What `SupportGrantsService` reads of a grant: its times, the grantee's account and the approver's name. */
export const SUPPORT_GRANT_SELECT = {
  id: true,
  reason: true,
  createdAt: true,
  approvedAt: true,
  validUntil: true,
  declinedAt: true,
  revokedAt: true,
  granteeAccount: { select: { ...NAME_SELECT, email: true } },
  grantedByStaff: { select: { activatedAt: true, userAccount: { select: NAME_SELECT } } },
} as const satisfies Prisma.SupportGrantSelect

export type SupportGrantModel = Prisma.SupportGrantGetPayload<{ select: typeof SUPPORT_GRANT_SELECT }>

export interface SupportGrantExtra {
  now: Date
}

const fullName = (account: { firstName: string | null; lastName: string | null }): string | null => {
  const name = [account.firstName, account.lastName].filter((part) => part).join(' ')
  return name === '' ? null : name
}

@Injectable()
export class SupportGrantsMapper {
  mapSupportGrantToDto(grant: SupportGrantModel, extra: SupportGrantExtra): SupportGrantDto {
    const approver = grant.grantedByStaff
    return {
      id: grant.id,
      grantee: grant.granteeAccount
        ? { name: fullName(grant.granteeAccount), email: grant.granteeAccount.email }
        : null,
      reason: grant.reason,
      requestedAt: grant.createdAt,
      state: supportGrantState(grant, extra.now),
      validUntil: grant.validUntil,
      approvedByName: approver?.activatedAt ? fullName(approver.userAccount) : null,
    }
  }

  mapArraySupportGrantToDto(grants: readonly SupportGrantModel[], extra: SupportGrantExtra): SupportGrantDto[] {
    return grants.map((grant) => this.mapSupportGrantToDto(grant, extra))
  }
}
