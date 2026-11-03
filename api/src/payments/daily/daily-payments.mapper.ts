import { Injectable } from '@nestjs/common'

import { DuePartPurpose, OrderLineKind, Prisma, Tender } from '../../../generated/prisma'
import { DeskCustomerDto } from '../desk/desk-payments.dto'
import { DESK_CUSTOMER_SELECT, DeskPaymentsMapper } from '../desk/desk-payments.mapper'
import { STAFF_NAME_SELECT, staffNameOf } from '../refunds/refund.mapper'
import {
  DailyDrawerDto,
  DailyItemDto,
  DailyMethodSumDto,
  DailyRowDto,
  DailyStaffOptionDto,
  DailyStaffSumDto,
} from './daily-payments.dto'
import { DailyItemKindEnum, DailyMethodEnum, DailyRowKindEnum } from './daily-payments.enum'

/**
 * The method is a function of the tender alone (credit design §8.1). Null means nothing was tendered, so the row is not on
 * this list and in no sum: a refund to credit, whose `tender` is null. A draw on credit is its own method, "not income".
 */
export function methodOf(tender: Tender | null): DailyMethodEnum | null {
  switch (tender) {
    case Tender.cash:
      return DailyMethodEnum.CASH
    case Tender.card_terminal:
      return DailyMethodEnum.CARD_TERMINAL
    case Tender.gateway:
      return DailyMethodEnum.ONLINE
    case Tender.voucher:
      return DailyMethodEnum.VOUCHER
    case Tender.credit:
      return DailyMethodEnum.CREDIT
    case null:
      return null
  }
}

/** The tenders the day's queries read. */
export const COUNTED_TENDERS: readonly Tender[] = Object.values(Tender).filter((tender) => methodOf(tender) !== null)

const METHODS: readonly DailyMethodEnum[] = [
  DailyMethodEnum.CASH,
  DailyMethodEnum.CARD_TERMINAL,
  DailyMethodEnum.ONLINE,
  DailyMethodEnum.VOUCHER,
  DailyMethodEnum.CREDIT,
]

export const DAILY_CUSTOMER_SELECT = {
  ...DESK_CUSTOMER_SELECT,
  mergedInto: { select: DESK_CUSTOMER_SELECT },
} satisfies Prisma.CustomerProfileSelect

type DailyCustomerRow = Prisma.CustomerProfileGetPayload<{ select: typeof DAILY_CUSTOMER_SELECT }>

const DOCUMENT_NUMBER = {
  select: { number: true },
  orderBy: { issuedAt: 'asc' },
  take: 1,
} satisfies Prisma.BillingDocumentFindManyArgs

export const DAILY_PAYMENT_SELECT = {
  id: true,
  tender: true,
  amountMinor: true,
  testMode: true,
  paidAt: true,
  customerProfileId: true,
  recordedByStaffId: true,
  recordedByStaff: { select: STAFF_NAME_SELECT },
  parts: {
    select: { orderId: true, bookingId: true, orderDuePart: { select: { purpose: true } } },
    orderBy: { id: 'asc' },
  },
  // A receipt or an invoice; a refund's credit note is on the refund's own row.
  documents: { ...DOCUMENT_NUMBER, where: { kind: { not: 'credit_note' } } },
} satisfies Prisma.PaymentSelect

export const DAILY_REFUND_SELECT = {
  id: true,
  paymentId: true,
  orderId: true,
  bookingId: true,
  tender: true,
  amountMinor: true,
  roundingMinor: true,
  acceptedAt: true,
  order: { select: { customerProfileId: true } },
  payment: {
    select: {
      testMode: true,
      parts: {
        select: { orderId: true, bookingId: true, orderDuePart: { select: { purpose: true } } },
        orderBy: { id: 'asc' },
      },
    },
  },
  staffId: true,
  staff: { select: STAFF_NAME_SELECT },
  documents: DOCUMENT_NUMBER,
} satisfies Prisma.RefundSelect

type DailyPaymentRow = Prisma.PaymentGetPayload<{ select: typeof DAILY_PAYMENT_SELECT }>
type DailyRefundRow = Prisma.RefundGetPayload<{ select: typeof DAILY_REFUND_SELECT }>

type StaffOptionRow = Prisma.StaffMemberGetPayload<{ select: { id: true } & typeof STAFF_NAME_SELECT }>

/** One line of the day's single group-by: payments and refunds per tender, staff member and test mode. */
export interface DailyGroup {
  kind: DailyRowKindEnum
  tender: Tender
  staffMemberId: string | null
  testMode: boolean
  count: number
  /** What the tender took, or what left it. */
  sumMinor: number
}

export interface DailyLabels {
  resourceOf: ReadonlyMap<string, string>
  linesOf: ReadonlyMap<string, readonly { kind: OrderLineKind; label: string | null }[]>
}

export interface DailyRowExtra {
  customers: ReadonlyMap<string, DailyCustomerRow>
  labels: DailyLabels
  /** `toStaffNames`: the day's names, two people never read alike. */
  staffNames: ReadonlyMap<string, string | null>
}

interface DailyPart {
  orderId: string
  bookingId: string | null
  purpose: DuePartPurpose
}

const unique = (values: readonly string[]): string[] => [...new Set(values)]

const sumOf = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0)

const lineItemKind = (kind: OrderLineKind): DailyItemKindEnum => {
  switch (kind) {
    case OrderLineKind.court_time:
    case OrderLineKind.surcharge:
    case OrderLineKind.add_on:
    case OrderLineKind.discount:
    case OrderLineKind.reversal:
      return DailyItemKindEnum.BOOKING
    case OrderLineKind.cancellation_fee:
    case OrderLineKind.no_show_fee:
      return DailyItemKindEnum.FEE
    case OrderLineKind.product:
      return DailyItemKindEnum.PRODUCT
    case OrderLineKind.credit_top_up:
      return DailyItemKindEnum.CREDIT_TOP_UP
    case OrderLineKind.credit_payout:
      return DailyItemKindEnum.CREDIT_PAYOUT
    case OrderLineKind.imported:
      return DailyItemKindEnum.OTHER
  }
}

@Injectable()
export class DailyPaymentsMapper {
  constructor(private readonly desk: DeskPaymentsMapper) {}

  mapPaymentToRow(payment: DailyPaymentRow, at: Date, extra: DailyRowExtra): DailyRowDto {
    return {
      id: payment.id,
      kind: DailyRowKindEnum.PAYMENT,
      paymentId: payment.id,
      at,
      customer: this.customerOf(payment.customerProfileId, extra),
      item: this.itemOf(
        payment.parts.map((part) => ({ ...part, purpose: part.orderDuePart.purpose })),
        extra.labels,
      ),
      method: this.countedMethod(payment.tender),
      staffName: this.staffNameOf(payment.recordedByStaffId, payment.recordedByStaff, extra),
      amountMinor: payment.amountMinor,
      documentNumber: payment.documents[0]?.number ?? null,
      testMode: payment.testMode,
    }
  }

  mapRefundToRow(refund: DailyRefundRow, at: Date, extra: DailyRowExtra): DailyRowDto {
    return {
      id: refund.id,
      kind: DailyRowKindEnum.REFUND,
      paymentId: refund.paymentId,
      at,
      customer: this.customerOf(refund.order.customerProfileId, extra),
      item: this.itemOf(this.refundedParts(refund), extra.labels),
      method: this.countedMethod(refund.tender),
      staffName: this.staffNameOf(refund.staffId, refund.staff, extra),
      // What left the drawer: the order's money and the rounding (plan P13).
      amountMinor: 0 - refund.amountMinor - refund.roundingMinor,
      documentNumber: refund.documents[0]?.number ?? null,
      testMode: refund.payment?.testMode ?? false,
    }
  }

  /** What it gave back reads as what was paid: the payment's parts of this order and booking, so a fee stays a fee. */
  private refundedParts(refund: DailyRefundRow): DailyPart[] {
    const parts = (refund.payment?.parts ?? [])
      .filter(
        ({ orderId, bookingId }) =>
          orderId === refund.orderId &&
          (bookingId === null || refund.bookingId === null || bookingId === refund.bookingId),
      )
      .map((part) => ({ ...part, purpose: part.orderDuePart.purpose }))
    if (parts.length > 0) return parts
    return [{ orderId: refund.orderId, bookingId: refund.bookingId, purpose: DuePartPurpose.charge }]
  }

  /** The sums count what is not a test row; every list folds the same group-by, so they agree with the rows. */
  toByMethod(groups: readonly DailyGroup[]): DailyMethodSumDto[] {
    return METHODS.map((method) => {
      const ofMethod = groups.filter((group) => methodOf(group.tender) === method)
      return {
        method,
        testCount: sumOf(ofMethod.filter((group) => group.testMode).map((group) => group.count)),
        ...this.figuresOf(ofMethod),
      }
    })
  }

  /** What each took in. A draw on credit is not income, so it has its method row and no share here (G-KC8). */
  toByStaff(groups: readonly DailyGroup[], names: ReadonlyMap<string, string | null>): DailyStaffSumDto[] {
    const income = groups.filter((group) => group.tender !== Tender.credit)
    const staffIds = unique(income.flatMap((group) => (group.staffMemberId === null ? [] : [group.staffMemberId])))
    return staffIds
      .map((staffMemberId) => ({
        staffMemberId,
        name: names.get(staffMemberId) ?? null,
        ...this.figuresOf(income.filter((group) => group.staffMemberId === staffMemberId)),
      }))
      .filter((row) => row.count + row.refundCount > 0)
      .sort((a, b) => b.sumMinor - a.sumMinor || a.staffMemberId.localeCompare(b.staffMemberId))
  }

  toDrawer(groups: readonly DailyGroup[]): DailyDrawerDto {
    const cash = groups.filter((group) => group.tender === Tender.cash && !group.testMode)
    const sumOfKind = (kind: DailyRowKindEnum): number =>
      sumOf(cash.filter((group) => group.kind === kind).map((group) => group.sumMinor))
    const cashInMinor = sumOfKind(DailyRowKindEnum.PAYMENT)
    const cashOutMinor = sumOfKind(DailyRowKindEnum.REFUND)
    return { cashInMinor, cashOutMinor, cashNetMinor: cashInMinor - cashOutMinor }
  }

  /**
   * The desk's short name ("Jana N."), or the full name where two of the centre's staff would read alike (breaker S4):
   * the day's lists tell people apart by name alone.
   */
  toStaffNames(rows: readonly StaffOptionRow[]): Map<string, string | null> {
    const short = rows.map((row) => staffNameOf(row))
    const taken = (name: string | null) => name !== null && short.filter((other) => other === name).length > 1
    return new Map(
      rows.map((row, index) => {
        const name = short[index] ?? null
        if (!taken(name)) return [row.id, name]
        const { firstName, lastName } = row.userAccount
        return [row.id, [firstName, lastName].filter((part) => part).join(' ')]
      }),
    )
  }

  private staffNameOf(
    staffId: string | null,
    staff: Parameters<typeof staffNameOf>[0],
    extra: DailyRowExtra,
  ): string | null {
    return (staffId === null ? undefined : extra.staffNames.get(staffId)) ?? staffNameOf(staff)
  }

  toStaffOptions(names: ReadonlyMap<string, string | null>): DailyStaffOptionDto[] {
    return [...names]
      .flatMap(([staffMemberId, name]) => (name === null ? [] : [{ staffMemberId, name }]))
      .sort((a, b) => a.name.localeCompare(b.name) || a.staffMemberId.localeCompare(b.staffMemberId))
  }

  private figuresOf(groups: readonly DailyGroup[]): { count: number; refundCount: number; sumMinor: number } {
    const counted = groups.filter((group) => !group.testMode)
    const payments = counted.filter((group) => group.kind === DailyRowKindEnum.PAYMENT)
    const refunds = counted.filter((group) => group.kind === DailyRowKindEnum.REFUND)
    return {
      count: sumOf(payments.map((group) => group.count)),
      refundCount: sumOf(refunds.map((group) => group.count)),
      sumMinor: sumOf(payments.map((group) => group.sumMinor)) - sumOf(refunds.map((group) => group.sumMinor)),
    }
  }

  private countedMethod(tender: Tender | null): DailyMethodEnum {
    const method = methodOf(tender)
    if (method === null)
      throw new Error(`A daily row was read with a tender that counts in no method: ${String(tender)}.`)
    return method
  }

  /** The current name: a merged duplicate reads as its survivor, an anonymised profile as its fixed label. */
  private customerOf(profileId: string, extra: DailyRowExtra): DeskCustomerDto {
    const row = extra.customers.get(profileId)
    if (!row) throw new Error(`A daily row names the profile ${profileId}, which was not read.`)
    return this.desk.mapCustomerToDto(row.mergedInto ?? row)
  }

  private itemOf(parts: readonly DailyPart[], labels: DailyLabels): DailyItemDto {
    const charges = parts.filter((part) => part.purpose === DuePartPurpose.charge)
    if (parts.length > 0 && charges.length === 0) return { kind: DailyItemKindEnum.FEE, names: [], withFee: false }
    const withFee = charges.length < parts.length
    const courts = charges.flatMap((part) => {
      const name = part.bookingId === null ? undefined : labels.resourceOf.get(part.bookingId)
      return name === undefined ? [] : [name]
    })
    if (courts.length > 0) return { kind: DailyItemKindEnum.BOOKING, names: unique(courts), withFee }
    // An order with no booking says what it was from its line.
    const lines = unique(charges.map((part) => part.orderId)).flatMap((orderId) => labels.linesOf.get(orderId) ?? [])
    const [first] = lines
    if (!first) return { kind: DailyItemKindEnum.OTHER, names: [], withFee }
    const sameKind = lines.filter((line) => line.kind === first.kind)
    return {
      kind: lineItemKind(first.kind),
      names: unique(sameKind.flatMap((line) => (line.label === null ? [] : [line.label]))),
      withFee,
    }
  }
}
