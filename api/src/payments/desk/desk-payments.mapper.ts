import { Injectable } from '@nestjs/common'

import { BillingDocument, DuePartPurpose, Prisma, Tender } from '../../../generated/prisma'
import {
  BillingDocumentDto,
  DeskCustomerDto,
  DeskDueItemDto,
  DeskPaymentDto,
  DeskRefundDto,
  OpenItemDto,
  RecordedPaymentDto,
} from './desk-payments.dto'
import { DueKindEnum } from './desk-payments.enum'

/** A profile as the desk names it; an anonymised one reads its fixed label from the same columns. */
export const DESK_CUSTOMER_SELECT = {
  id: true,
  anonymisedAt: true,
  people: {
    where: { relation: 'self' },
    select: { firstName: true, lastName: true },
    take: 1,
  },
} satisfies Prisma.CustomerProfileSelect

export type DeskCustomerRow = Prisma.CustomerProfileGetPayload<{ select: typeof DESK_CUSTOMER_SELECT }>

/** A share with the facts its row shows, before it becomes a `DeskDueItemDto`. */
export interface DueShare {
  orderId: string
  duePartId: string
  bookingId: string | null
  outstandingMinor: number
  purpose: DuePartPurpose
  booking: { startsAt: Date; activityName: string; resourceName: string } | null
}

const STAFF_SELECT = {
  activatedAt: true,
  userAccount: { select: { firstName: true, lastName: true } },
} satisfies Prisma.StaffMemberSelect

export const DESK_PAYMENT_SELECT = {
  id: true,
  tender: true,
  status: true,
  amountMinor: true,
  roundingMinor: true,
  tenderedMinor: true,
  currency: true,
  paidAt: true,
  testMode: true,
  customerProfile: { select: DESK_CUSTOMER_SELECT },
  recordedByStaff: { select: STAFF_SELECT },
  parts: {
    select: { orderDuePartId: true, bookingId: true, orderId: true, amountMinor: true },
    orderBy: { id: 'asc' },
  },
  refunds: {
    select: {
      id: true,
      paymentId: true,
      amountMinor: true,
      target: true,
      tender: true,
      status: true,
      reason: true,
      note: true,
      createdAt: true,
      acceptedAt: true,
      staff: { select: STAFF_SELECT },
    },
    orderBy: { createdAt: 'asc' },
  },
  documents: { orderBy: { issuedAt: 'asc' } },
} satisfies Prisma.PaymentSelect

type DeskPaymentRow = Prisma.PaymentGetPayload<{ select: typeof DESK_PAYMENT_SELECT }>

const staffNameOf = (staff: Prisma.StaffMemberGetPayload<{ select: typeof STAFF_SELECT }> | null): string | null => {
  if (!staff?.activatedAt) return null
  const { firstName, lastName } = staff.userAccount
  const name = [firstName, lastName ? `${lastName.charAt(0)}.` : null].filter((part) => part).join(' ')
  return name === '' ? null : name
}

@Injectable()
export class DeskPaymentsMapper {
  mapCustomerToDto(row: DeskCustomerRow): DeskCustomerDto {
    const [self] = row.people
    return {
      id: row.id,
      name: [self?.firstName, self?.lastName].filter((part) => part).join(' '),
      anonymised: row.anonymisedAt !== null,
    }
  }

  mapShareToDto(share: DueShare): DeskDueItemDto {
    return {
      duePartId: share.duePartId,
      bookingId: share.bookingId,
      orderId: share.orderId,
      kind: share.purpose === DuePartPurpose.fee ? DueKindEnum.FEE : DueKindEnum.CHARGE,
      activityName: share.booking?.activityName ?? null,
      resourceName: share.booking?.resourceName ?? null,
      startsAt: share.booking?.startsAt ?? null,
      outstandingMinor: share.outstandingMinor,
    }
  }

  mapOpenItemToDto(share: DueShare, customer: DeskCustomerRow, dueAt: Date): OpenItemDto {
    return Object.assign(this.mapShareToDto(share), { customer: this.mapCustomerToDto(customer), dueAt })
  }

  mapDocumentToDto(document: BillingDocument): BillingDocumentDto {
    return {
      id: document.id,
      number: document.number,
      kind: document.kind,
      issuedAt: document.issuedAt,
      totalMinor: document.totalMinor,
      currency: document.currency,
      testMode: document.testMode,
      ready: document.renderedAt !== null,
    }
  }

  mapRecordedToDto(
    payment: {
      id: string
      tender: Tender
      amountMinor: number
      roundingMinor: number
      tenderedMinor: number | null
    },
    receipt: BillingDocument,
  ): RecordedPaymentDto {
    return {
      id: payment.id,
      tender: payment.tender,
      amountMinor: payment.amountMinor,
      roundingMinor: payment.roundingMinor,
      tenderedMinor: payment.tenderedMinor,
      changeMinor: payment.tenderedMinor === null ? null : payment.tenderedMinor - payment.amountMinor,
      receipt: this.mapDocumentToDto(receipt),
    }
  }

  mapPaymentToDto(row: DeskPaymentRow, extra: { mayReadNote: boolean }): DeskPaymentDto {
    const refunded = row.refunds
      .filter((refund) => refund.status !== 'failed')
      .reduce((sum, refund) => sum + refund.amountMinor, 0)
    return {
      id: row.id,
      tender: row.tender,
      status: row.status,
      amountMinor: row.amountMinor,
      roundingMinor: row.roundingMinor,
      tenderedMinor: row.tenderedMinor,
      currency: row.currency,
      paidAt: row.paidAt,
      testMode: row.testMode,
      customer: this.mapCustomerToDto(row.customerProfile),
      recordedByName: staffNameOf(row.recordedByStaff),
      parts: row.parts.map((part) => ({
        duePartId: part.orderDuePartId,
        bookingId: part.bookingId,
        orderId: part.orderId,
        amountMinor: part.amountMinor,
      })),
      refundableMinor: Math.max(0, row.amountMinor - row.roundingMinor - refunded),
      refunds: row.refunds.map((refund): DeskRefundDto => ({
        id: refund.id,
        paymentId: refund.paymentId,
        amountMinor: refund.amountMinor,
        target: refund.target,
        tender: refund.tender,
        status: refund.status,
        reason: refund.reason,
        hasNote: refund.note !== null,
        note: extra.mayReadNote ? refund.note : null,
        at: refund.acceptedAt ?? refund.createdAt,
        staffName: staffNameOf(refund.staff),
      })),
      documents: row.documents.map((document) => this.mapDocumentToDto(document)),
    }
  }
}
