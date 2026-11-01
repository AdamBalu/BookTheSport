import { HttpStatus, Injectable } from '@nestjs/common'
import { randomUUID } from 'node:crypto'

import {
  ActorKind,
  BillingDocument,
  BillingDocumentKind,
  Currency,
  DuePartPurpose,
  OrderLineKind,
  PaymentStatus,
  Prisma,
  RefundReason,
  RefundStatus,
} from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { settledByBooking } from '../ledger/balances'
import { currentPriceLines } from '../orders/order-lines'
import { TenantTx } from '../settlement/settlement.port'
import { DocumentLine, documentLines, DocumentPart, SourceLine } from './document-lines'
import { NumberSeriesService } from './number-series.service'
import { retentionUntil } from './retention'

/** The layout's version: a correction of what a document prints is a new version, never a rewrite of an issued one. */
const TEMPLATE_VERSION = 1
/** Payments design §2.13: a test document takes no series number, so a test can never burn or disorder a live series. */
const TEST_NUMBER_PREFIX = 'TEST-'
const TEST_NUMBER_ID_LENGTH = 8

const FEE_LINE_KINDS: readonly OrderLineKind[] = [OrderLineKind.cancellation_fee, OrderLineKind.no_show_fee]

/** An invoice's buyer, as typed: digits and shape checked at the boundary, no register lookup (§2.13). */
export interface InvoiceBuyer {
  companyName: string
  ico: string
  dic: string | null
  addressLines: string[]
}

/**
 * What a document says, fixed at issue: a later change of company details never alters it. T7 renders it. It holds no
 * customer's name; only an invoice and its credit note carry a buyer, in their own column.
 */
export interface BillingSnapshot {
  templateVersion: number
  company: { legalName: string; ico: string | null; dic: string | null; addressLines: string[]; vatPayer: boolean }
  look: {
    centreName: string
    accentColor: string | null
    fontPairKey: string | null
    logoDocumentId: string | null
    phone: string | null
    email: string | null
  }
  /** The centre's zone, in which every time on the document prints. */
  timezone: string
  /** When the money came, for an invoice's "uhrazeno"; null on a credit note. */
  paidAt: string | null
  /** The document this one refers to: a credit note's original, an invoice's receipt. */
  originalNumber: string | null
  /** A credit note's refund: where the money went, and why. */
  refund: { target: string; reason: string } | null
  lines: (DocumentLine & {
    activityName: string | null
    resourceName: string | null
    startsAt: string | null
    endsAt: string | null
  })[]
  vatBreakdown: { rateBp: number; grossMinor: number; vatMinor: number }[]
  tender: string | null
  roundingMinor: number
  tenderedMinor: number | null
  changeMinor: number | null
}

const PAYMENT_SELECT = {
  id: true,
  centreId: true,
  customerProfileId: true,
  tender: true,
  status: true,
  amountMinor: true,
  roundingMinor: true,
  tenderedMinor: true,
  currency: true,
  testMode: true,
  paidAt: true,
  customerProfile: { select: { language: true } },
  parts: {
    select: {
      orderId: true,
      bookingId: true,
      amountMinor: true,
      orderDuePart: { select: { purpose: true } },
    },
  },
  refunds: { select: { amountMinor: true, status: true, reason: true } },
} satisfies Prisma.PaymentSelect

type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof PAYMENT_SELECT }>

/** What every document of a centre needs of it, read at issue. */
interface Issuer {
  timezone: string
  country: 'CZ' | 'SK'
  company: BillingSnapshot['company']
  look: BillingSnapshot['look']
}

/** One document, ready to number and write. */
interface DocumentDraft {
  kind: BillingDocumentKind
  centreId: string
  paymentId: string | null
  refundId: string | null
  orderId: string | null
  subjectProfileId: string | null
  originalDocumentId: string | null
  totalMinor: number
  currency: Currency
  testMode: boolean
  language: Prisma.BillingDocumentUncheckedCreateInput['language']
  buyer: InvoiceBuyer | null
  issuer: Issuer
  issuedAt: Date
  body: Pick<
    BillingSnapshot,
    | 'lines'
    | 'vatBreakdown'
    | 'tender'
    | 'roundingMinor'
    | 'tenderedMinor'
    | 'changeMinor'
    | 'paidAt'
    | 'originalNumber'
    | 'refund'
  >
}

/**
 * Whether a paid payment can still have an invoice (§2.13): not late money that went back, and not one with nothing left
 * of it. Refunds that failed don't count: that money stayed. Credit and voucher draws are an open question for the
 * accountant, so they stay as they are. Pure, for the answers that offer the button and the route that issues it.
 */
export const invoiceAllowed = (payment: {
  amountMinor: number
  roundingMinor: number
  refunds: readonly { amountMinor: number; status: RefundStatus; reason: RefundReason }[]
}): boolean => {
  const standing = payment.refunds.filter((refund) => refund.status !== RefundStatus.failed)
  if (standing.some((refund) => refund.reason === RefundReason.payment_too_late)) return false
  const refunded = standing.reduce((sum, { amountMinor }) => sum + amountMinor, 0)
  return payment.amountMinor - payment.roundingMinor - refunded > 0
}

const changeOf = (payment: { tenderedMinor: number | null; amountMinor: number }): number | null =>
  payment.tenderedMinor === null ? null : payment.tenderedMinor - payment.amountMinor

const oneOrNull = (ids: readonly string[]): string | null => {
  const distinct = [...new Set(ids)]
  return distinct.length === 1 ? (distinct[0] ?? null) : null
}

/**
 * The centre's documents (PAY-4, TEN-5, payments design §2.13): issued in the transaction of their cause, with a full
 * snapshot. The number is taken last, because its row stays locked until commit (§6). A receipt prints no customer name,
 * so it names no subject either; rendering and mail come after commit (T7).
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly series: NumberSeriesService,
    private readonly audit: AuditService,
  ) {}

  /** One per paid `Payment`, whoever took it. */
  async issueReceipt(tx: TenantTx, payment: { id: string }): Promise<BillingDocument> {
    const row = await this.paidPayment(tx, payment.id)
    const issuer = await this.issuerOf(tx, row.centreId)
    return this.issue(tx, {
      ...this.ofPayment(row, issuer),
      kind: BillingDocumentKind.receipt,
      subjectProfileId: null,
      buyer: null,
      body: await this.bodyOf(tx, row, issuer),
    })
  }

  /** On request, one per payment. The buyer stays on it through anonymisation, until `retainUntil` (§2.13). */
  async issueInvoice(
    tx: TenantTx,
    payment: { id: string },
    buyer: InvoiceBuyer,
    actor: { kind: ActorKind },
  ): Promise<BillingDocument> {
    const row = await this.paidPayment(tx, payment.id)
    const existing = await tx.billingDocument.count({
      where: { paymentId: row.id, kind: BillingDocumentKind.invoice },
    })
    if (existing > 0)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.INVOICE_EXISTS, 'This payment already has an invoice.')
    if (!invoiceAllowed(row))
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.INVOICE_NOT_AVAILABLE,
        'This payment went back, so it cannot have an invoice.',
      )
    const issuer = await this.issuerOf(tx, row.centreId)
    const receipt = await tx.billingDocument.findFirst({
      where: { paymentId: row.id, kind: BillingDocumentKind.receipt },
      select: { number: true },
    })
    const document = await this.issue(tx, {
      ...this.ofPayment(row, issuer),
      // Issued now, whenever the money came: its number and retention follow; the payment's date prints beside it.
      issuedAt: new Date(),
      kind: BillingDocumentKind.invoice,
      subjectProfileId: row.customerProfileId,
      buyer,
      body: { ...(await this.bodyOf(tx, row, issuer)), originalNumber: receipt?.number ?? null },
    })
    // Online invoices have no staff actor, and ADM-5 is staff actions (§6).
    if (actor.kind === ActorKind.staff)
      await this.audit.record(tx, {
        entityType: 'BillingDocument',
        entityId: document.id,
        oldValues: null,
        newValues: { number: document.number, kind: document.kind, paymentId: row.id },
        anchors: { customerProfileId: row.customerProfileId },
      })
    return document
  }

  /**
   * One per `accepted` refund, referencing the original document and copying the buyer of an invoice. `amountMinor` is in
   * the order's money and the lines follow it; the total is what really went back, with the refund's rounding (plan P13).
   */
  async issueCreditNote(tx: TenantTx, refund: { id: string }): Promise<BillingDocument> {
    const row = await tx.refund.findUniqueOrThrow({
      where: { id: refund.id },
      select: {
        id: true,
        centreId: true,
        status: true,
        orderId: true,
        bookingId: true,
        amountMinor: true,
        roundingMinor: true,
        tender: true,
        target: true,
        reason: true,
        createdAt: true,
        ledgerTransaction: {
          select: {
            entries: {
              where: { orderDuePartId: { not: null } },
              select: { bookingId: true, amountMinor: true, orderDuePart: { select: { purpose: true } } },
            },
          },
        },
        order: { select: { currency: true, customerProfileId: true, customerProfile: { select: { language: true } } } },
        payment: { select: { testMode: true, customerProfileId: true } },
        paymentId: true,
      },
    })
    if (row.status !== RefundStatus.accepted) throw new Error('A credit note is issued for an accepted refund.')
    const issuer = await this.issuerOf(tx, row.centreId)
    const documents =
      row.paymentId === null
        ? []
        : await tx.billingDocument.findMany({
            where: {
              paymentId: row.paymentId,
              kind: { in: [BillingDocumentKind.receipt, BillingDocumentKind.invoice] },
            },
            select: { id: true, kind: true, buyer: true, number: true },
          })
    const invoice = documents.find((document) => document.kind === BillingDocumentKind.invoice)
    const original = invoice ?? documents[0] ?? null
    const parts = await this.creditNoteParts(tx, row)
    const printed = await this.printedLines(tx, [row.orderId], parts, issuer.company.vatPayer)
    return this.issue(tx, {
      kind: BillingDocumentKind.credit_note,
      centreId: row.centreId,
      paymentId: row.paymentId,
      refundId: row.id,
      orderId: row.orderId,
      subjectProfileId: invoice ? (row.payment?.customerProfileId ?? row.order.customerProfileId) : null,
      originalDocumentId: original?.id ?? null,
      totalMinor: row.amountMinor + row.roundingMinor,
      currency: row.order.currency,
      testMode: row.payment?.testMode ?? false,
      language: row.order.customerProfile.language,
      buyer: invoice ? (invoice.buyer as unknown as InvoiceBuyer) : null,
      issuer,
      issuedAt: new Date(),
      body: {
        ...printed,
        tender: row.tender,
        roundingMinor: row.roundingMinor,
        tenderedMinor: null,
        changeMinor: null,
        paidAt: null,
        originalNumber: original?.number ?? null,
        refund: { target: row.target, reason: row.reason },
      },
    })
  }

  /**
   * What a refund gave back, by what its own entries took: a fee part's money prints as that fee, at its own rate. A fee
   * kept out of a court's money sits on the charge part, so what a later refund takes below the fee is that fee too. With
   * no entries to read (a planted sum), the whole amount is the booking's charge.
   */
  private async creditNoteParts(
    tx: TenantTx,
    refund: {
      bookingId: string | null
      amountMinor: number
      createdAt: Date
      ledgerTransaction: {
        entries: readonly {
          bookingId: string | null
          amountMinor: bigint
          orderDuePart: { purpose: DuePartPurpose } | null
        }[]
      }
    },
  ): Promise<DocumentPart[]> {
    const { entries } = refund.ledgerTransaction
    if (entries.length === 0)
      return [{ purpose: DuePartPurpose.charge, bookingId: refund.bookingId, amountMinor: refund.amountMinor }]
    const parts: DocumentPart[] = []
    for (const { bookingId, amountMinor, orderDuePart } of entries) {
      const whole = Number(amountMinor)
      if (orderDuePart?.purpose === DuePartPurpose.fee) {
        parts.push({ purpose: DuePartPurpose.fee, bookingId, amountMinor: whole })
        continue
      }
      const feeMinor = await this.keptFeeTakenBy(tx, refund, bookingId, whole)
      if (feeMinor > 0) parts.push({ purpose: DuePartPurpose.fee, bookingId, amountMinor: feeMinor })
      if (whole > feeMinor) parts.push({ purpose: DuePartPurpose.charge, bookingId, amountMinor: whole - feeMinor })
    }
    return parts
  }

  /** How much of a charge share's refund came out of a fee the booking kept: what stood after it, short of the fee. */
  private async keptFeeTakenBy(
    tx: TenantTx,
    refund: { createdAt: Date },
    bookingId: string | null,
    amountMinor: number,
  ): Promise<number> {
    if (bookingId === null) return 0
    const { _sum: fee } = await tx.orderLine.aggregate({
      where: { bookingId, kind: { in: [...FEE_LINE_KINDS] }, deletedAt: null },
      _sum: { amountMinor: true },
    })
    if (!fee.amountMinor) return 0
    // Refunds after this one are added back, so a gateway refund accepted late reads the booking as it stood.
    const { _sum: later } = await tx.refund.aggregate({
      where: { bookingId, status: { not: RefundStatus.failed }, createdAt: { gt: refund.createdAt } },
      _sum: { amountMinor: true },
    })
    const settled = (await settledByBooking(tx, [bookingId])).get(bookingId) ?? 0
    return Math.min(amountMinor, Math.max(0, fee.amountMinor - settled - (later.amountMinor ?? 0)))
  }

  private async paidPayment(tx: TenantTx, paymentId: string): Promise<PaymentRow> {
    const row = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, select: PAYMENT_SELECT })
    if (row.status !== PaymentStatus.paid)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CONFLICT, 'Only a paid payment has documents.')
    return row
  }

  private ofPayment(
    row: PaymentRow,
    issuer: Issuer,
  ): Pick<
    DocumentDraft,
    | 'centreId'
    | 'paymentId'
    | 'refundId'
    | 'orderId'
    | 'originalDocumentId'
    | 'totalMinor'
    | 'currency'
    | 'testMode'
    | 'language'
    | 'issuer'
    | 'issuedAt'
  > {
    return {
      centreId: row.centreId,
      paymentId: row.id,
      refundId: null,
      orderId: oneOrNull(row.parts.map((part) => part.orderId)),
      originalDocumentId: null,
      totalMinor: row.amountMinor,
      currency: row.currency,
      testMode: row.testMode,
      language: row.customerProfile.language,
      issuer,
      issuedAt: row.paidAt ?? new Date(),
    }
  }

  private async bodyOf(tx: TenantTx, row: PaymentRow, issuer: Issuer): Promise<DocumentDraft['body']> {
    const parts = row.parts.map((part): DocumentPart => ({
      purpose: part.orderDuePart.purpose,
      bookingId: part.bookingId,
      amountMinor: part.amountMinor,
    }))
    const printed = await this.printedLines(
      tx,
      row.parts.map((part) => part.orderId),
      parts,
      issuer.company.vatPayer,
    )
    return {
      ...printed,
      tender: row.tender,
      roundingMinor: row.roundingMinor,
      tenderedMinor: row.tenderedMinor,
      changeMinor: changeOf(row),
      paidAt: row.paidAt?.toISOString() ?? null,
      originalNumber: null,
      refund: null,
    }
  }

  /** `documentLines` over the orders' lines, with the booking facts a document prints. */
  private async printedLines(
    tx: TenantTx,
    orderIds: readonly string[],
    parts: readonly DocumentPart[],
    vatPayer: boolean,
  ): Promise<Pick<BillingSnapshot, 'lines' | 'vatBreakdown'>> {
    const rows = await tx.orderLine.findMany({
      where: { orderId: { in: [...new Set(orderIds)] }, deletedAt: null },
      select: { bookingId: true, kind: true, label: true, amountMinor: true, vatRateBp: true, revision: true },
      orderBy: { id: 'asc' },
    })
    const printed = documentLines(parts, sourceLinesOf(rows), vatPayer)
    const bookingIds = printed.lines.flatMap((line) => (line.bookingId === null ? [] : [line.bookingId]))
    const bookings = await tx.booking.findMany({
      where: { id: { in: [...new Set(bookingIds)] } },
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        activity: { select: { name: true } },
        resource: { select: { name: true } },
      },
    })
    const factsOf = new Map(bookings.map((booking) => [booking.id, booking]))
    return {
      vatBreakdown: printed.vatBreakdown,
      lines: printed.lines.map((line) => {
        const facts = line.bookingId === null ? undefined : factsOf.get(line.bookingId)
        return {
          ...line,
          activityName: facts?.activity.name ?? null,
          resourceName: facts?.resource.name ?? null,
          startsAt: facts?.startsAt.toISOString() ?? null,
          endsAt: facts?.endsAt.toISOString() ?? null,
        }
      }),
    }
  }

  private async issuerOf(tx: TenantTx, centreId: string): Promise<Issuer> {
    const centre = await tx.centre.findUniqueOrThrow({
      where: { id: centreId },
      select: {
        name: true,
        timezone: true,
        site: {
          select: {
            accentColor: true,
            fontPairKey: true,
            logoDocumentId: true,
            contactPhoneE164: true,
            contactEmail: true,
          },
        },
      },
    })
    // `CompanyService.isComplete` gates every path that takes money.
    const company = await tx.centreCompany.findUniqueOrThrow({
      where: { centreId },
      select: { legalName: true, ico: true, dic: true, addressLines: true, country: true, vatPayer: true },
    })
    const { country, ...details } = company
    return {
      timezone: centre.timezone,
      country,
      company: details,
      look: {
        centreName: centre.name,
        accentColor: centre.site?.accentColor ?? null,
        fontPairKey: centre.site?.fontPairKey ?? null,
        logoDocumentId: centre.site?.logoDocumentId ?? null,
        phone: centre.site?.contactPhoneE164 ?? null,
        email: centre.site?.contactEmail ?? null,
      },
    }
  }

  /** The number last: its row stays locked until commit. A test document's id is random, so its number stays unique. */
  private async issue(tx: TenantTx, draft: DocumentDraft): Promise<BillingDocument> {
    const { issuer, issuedAt, body, buyer, testMode } = draft
    const id = randomUUID()
    const numbered = testMode
      ? { number: `${TEST_NUMBER_PREFIX}${id.slice(0, TEST_NUMBER_ID_LENGTH)}`, numberSeriesId: null }
      : await this.liveNumber(tx, draft)
    const snapshot: BillingSnapshot = {
      templateVersion: TEMPLATE_VERSION,
      company: issuer.company,
      look: issuer.look,
      timezone: issuer.timezone,
      ...body,
    }
    return tx.billingDocument.create({
      data: {
        id,
        centreId: draft.centreId,
        numberSeriesId: numbered.numberSeriesId,
        paymentId: draft.paymentId,
        refundId: draft.refundId,
        orderId: draft.orderId,
        subjectProfileId: draft.subjectProfileId,
        originalDocumentId: draft.originalDocumentId,
        number: numbered.number,
        kind: draft.kind,
        totalMinor: draft.totalMinor,
        currency: draft.currency,
        vatBreakdown: body.vatBreakdown as unknown as Prisma.InputJsonValue,
        snapshot: snapshot as unknown as Prisma.InputJsonValue,
        ...(buyer === null ? {} : { buyer: buyer as unknown as Prisma.InputJsonValue }),
        language: draft.language,
        testMode,
        retainUntil: retentionUntil(issuer.country, issuedAt, issuer.timezone),
        issuedAt,
      },
    })
  }

  private async liveNumber(tx: TenantTx, draft: DocumentDraft): Promise<{ number: string; numberSeriesId: string }> {
    const { seriesId, number } = await this.series.next(tx, draft.kind, draft.issuedAt, draft.issuer.timezone)
    return { number, numberSeriesId: seriesId }
  }
}

/** The lines a due part stands for: per booking its current price lines for the charge, its fee lines for the fee. */
function sourceLinesOf(
  rows: readonly {
    bookingId: string | null
    kind: OrderLineKind
    label: string | null
    amountMinor: number
    vatRateBp: number
    revision: number
  }[],
): SourceLine[] {
  const byBooking = new Map<string | null, (typeof rows)[number][]>()
  for (const row of rows) byBooking.set(row.bookingId, [...(byBooking.get(row.bookingId) ?? []), row])
  return [...byBooking.entries()].flatMap(([bookingId, lines]) => [
    // An order with no booking has no revisions: every line that isn't a fee is what it charges.
    ...(bookingId === null
      ? lines.filter((line) => !FEE_LINE_KINDS.includes(line.kind))
      : currentPriceLines(lines)
    ).map((line) => sourceLine(line, DuePartPurpose.charge)),
    ...lines.filter((line) => FEE_LINE_KINDS.includes(line.kind)).map((line) => sourceLine(line, DuePartPurpose.fee)),
  ])
}

const sourceLine = (
  line: Pick<SourceLine, 'bookingId' | 'kind' | 'label' | 'amountMinor' | 'vatRateBp'>,
  purpose: DuePartPurpose,
): SourceLine => ({
  purpose,
  bookingId: line.bookingId,
  kind: line.kind,
  label: line.label,
  amountMinor: line.amountMinor,
  vatRateBp: line.vatRateBp,
})
