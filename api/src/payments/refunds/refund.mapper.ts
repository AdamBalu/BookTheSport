import { Injectable } from '@nestjs/common'

import { Prisma } from '../../../generated/prisma'
import { RefundDto } from './refunds.dto'

/** What a short staff name is made of; null until the member has activated. */
export const STAFF_NAME_SELECT = {
  activatedAt: true,
  userAccount: { select: { firstName: true, lastName: true } },
} satisfies Prisma.StaffMemberSelect

export const staffNameOf = (
  staff: Prisma.StaffMemberGetPayload<{ select: typeof STAFF_NAME_SELECT }> | null,
): string | null => {
  if (!staff?.activatedAt) return null
  const { firstName, lastName } = staff.userAccount
  const name = [firstName, lastName ? `${lastName.charAt(0)}.` : null].filter((part) => part).join(' ')
  return name === '' ? null : name
}

export const REFUND_INCLUDE = { staff: { select: STAFF_NAME_SELECT } } satisfies Prisma.RefundInclude

type RefundRow = Prisma.RefundGetPayload<{ include: typeof REFUND_INCLUDE }>

@Injectable()
export class RefundMapper {
  mapRefundToDto(refund: RefundRow): RefundDto {
    return {
      id: refund.id,
      paymentId: refund.paymentId,
      amountMinor: refund.amountMinor,
      target: refund.target,
      tender: refund.tender,
      status: refund.status,
      reason: refund.reason,
      hasNote: refund.note !== null,
      at: refund.acceptedAt ?? refund.createdAt,
      staffName: staffNameOf(refund.staff),
    }
  }
}
