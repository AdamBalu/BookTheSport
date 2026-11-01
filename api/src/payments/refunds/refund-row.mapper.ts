import { Injectable } from '@nestjs/common'

import { BillingDocument, Prisma } from '../../../generated/prisma'
import { DAILY_CUSTOMER_SELECT } from '../daily/daily-payments.mapper'
import { DeskPaymentsMapper } from '../desk/desk-payments.mapper'
import { REFUND_INCLUDE, RefundMapper } from './refund.mapper'
import { RefundRowDto } from './refund-rows.dto'

export const REFUND_ROW_INCLUDE = {
  ...REFUND_INCLUDE,
  order: { select: { customerProfile: { select: DAILY_CUSTOMER_SELECT } } },
} satisfies Prisma.RefundInclude

type RefundRow = Prisma.RefundGetPayload<{ include: typeof REFUND_ROW_INCLUDE }>

@Injectable()
export class RefundRowMapper {
  constructor(
    private readonly refunds: RefundMapper,
    private readonly desk: DeskPaymentsMapper,
  ) {}

  /** The current name: a merged duplicate reads as its survivor, an anonymised profile as its fixed label. */
  mapRowToDto(row: RefundRow, document: BillingDocument | null): RefundRowDto {
    const profile = row.order.customerProfile
    return Object.assign(this.refunds.mapRefundToDto(row), {
      customer: this.desk.mapCustomerToDto(profile.mergedInto ?? profile),
      document: document === null ? null : this.desk.mapDocumentToDto(document),
    })
  }
}
