import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, DuePartPurpose, PaymentStatus, Prisma, Tender } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffAccess } from '../../auth/authorization/staff-access.reader'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { BookingSettlementService } from '../../booking/settlement/booking-settlement.service'
import { addDays, instantAt, todayIn } from '../../catalogue/availability/local-time'
import { CompanyService } from '../../centre/company/company.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { BillingService } from '../../sales/billing/billing.service'
import { roundCash } from '../../sales/ledger/cash-rounding'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { OrdersService } from '../../sales/orders/orders.service'
import { AllocatedPart, allocateItems, OutstandingShare, splitAcrossTenders } from '../../sales/payments/allocation'
import { PaymentPostingService } from '../../sales/payments/payment-posting.service'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import {
  BillingDocumentDto,
  DeskDueDto,
  DeskDueQuery,
  DeskPaymentDto,
  DeskPaymentPreviewDto,
  DeskPaymentPreviewReqDto,
  InvoiceRequestDto,
  OpenItemDto,
  OpenItemsQuery,
  RecordedPaymentsDto,
  RecordPaymentsDto,
  RecordPaymentTenderDto,
} from './desk-payments.dto'
import { DeskTenderEnum } from './desk-payments.enum'
import {
  DESK_CUSTOMER_SELECT,
  DESK_PAYMENT_SELECT,
  DeskCustomerRow,
  DeskPaymentsMapper,
  DueShare,
} from './desk-payments.mapper'

/** The columns a tender's cash rounding decides (payments design §2.11). The drawer holds `amountMinor`. */
interface RoundedTender {
  deskTender: DeskTenderEnum
  tender: Tender
  dueMinor: number
  amountMinor: number
  roundingMinor: number
  tenderedMinor: number | null
}

const SHARE_BOOKING_SELECT = {
  id: true,
  startsAt: true,
  activity: { select: { name: true } },
  resource: { select: { name: true } },
} satisfies Prisma.BookingSelect

const sumOf = (rows: readonly { amountMinor: number }[]): number => rows.reduce((sum, row) => sum + row.amountMinor, 0)

const amountMismatch = (message: string) =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.PAYMENT_AMOUNT_MISMATCH, message)

const nothingDue = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.NOTHING_DUE,
    'This is more than is outstanding. It may have been paid in the meantime.',
  )

/**
 * Desk recording (PAY-2, payments design §2.11): takes due parts, not a person, so `LIVE_PROFILE` never applies and no
 * online rule does (debt, block, limit; ADR-0064). Taking money for an order is not a write about a person: an anonymised
 * or merged profile pays like any other, and its receipt prints no name either way.
 */
@Injectable()
export class DeskPaymentsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly centres: CentreContextStore,
    private readonly actors: ActorContextStore,
    private readonly company: CompanyService,
    private readonly orders: OrdersService,
    private readonly ledger: LedgerService,
    private readonly posting: PaymentPostingService,
    private readonly billing: BillingService,
    private readonly settlement: BookingSettlementService,
    private readonly audit: AuditService,
    private readonly mapper: DeskPaymentsMapper,
  ) {}

  /** Everything outstanding of the payer of the customer, booking or order asked about, preselected (§2.11). */
  async getDue(query: DeskDueQuery): Promise<DeskDueDto> {
    const tx = this.txHost.tx
    const focus = await this.focusOf(tx, query)
    const payer = await this.payerOf(tx, focus.profileId)
    const ids = [payer.id, ...(await this.mergedInto(tx, payer.id))]
    const rows = (await Promise.all(ids.map((profileId) => this.ledger.outstandingRows(tx, { profileId })))).flat()
    const shares = await this.hydrate(tx, rows)
    const centre = this.centre()
    const dayEnd = instantAt(addDays(todayIn(centre.timezone), 1), 0, centre.timezone)
    const awaiting = await this.awaitingCards(tx, shares)
    const due = shares.filter((share) => {
      if (share.bookingId === focus.bookingId || share.orderId === focus.orderId) return true
      if (share.purpose === DuePartPurpose.fee || share.booking === null) return true
      // A charge whose cards are still unresolved is the check-in's to settle (benefit-cards design §7.1), and a later
      // booking isn't asked for unless it is the one the desk opened.
      return share.booking.startsAt < dayEnd && !awaiting.has(share.bookingId ?? '')
    })
    return {
      customer: this.mapper.mapCustomerToDto(payer),
      items: due.map((share) => this.mapper.mapShareToDto(share)),
      currency: centre.currency,
    }
  }

  /** Every past-due item of the centre, oldest first, with "Anonymizovaný profil" where it applies (§2.11). */
  async getOpenItems(query: OpenItemsQuery): Promise<{ data: OpenItemDto[]; total: number }> {
    const tx = this.txHost.tx
    const { rows, total } = await this.ledger.openItems(tx, new Date(), {
      take: query.pageSize,
      skip: query.pageNumber * query.pageSize,
    })
    const shares = await this.hydrate(tx, rows)
    const profiles = await tx.customerProfile.findMany({
      where: { id: { in: [...new Set(rows.map((row) => row.profileId))] } },
      select: DESK_CUSTOMER_SELECT,
    })
    const profileOf = new Map(profiles.map((profile) => [profile.id, profile]))
    // `hydrate` keeps display order within a part; the page's order is the read's, oldest first.
    const shareOf = new Map(shares.map((share) => [`${share.duePartId}|${share.bookingId ?? ''}`, share]))
    const data = rows.flatMap((row): OpenItemDto[] => {
      const share = shareOf.get(`${row.duePartId}|${row.bookingId ?? ''}`)
      const profile = profileOf.get(row.profileId)
      if (!share || !profile) return []
      return [this.mapper.mapOpenItemToDto(share, profile, row.dueAt)]
    })
    return { data, total }
  }

  /** The rounded figures and the change: the server's arithmetic, so the client computes nothing that counts (XC-8). */
  preview(body: DeskPaymentPreviewReqDto): DeskPaymentPreviewDto {
    return {
      totalMinor: sumOf(body.items),
      tenders: this.roundedTenders(body).map(({ deskTender, dueMinor, amountMinor, roundingMinor, tenderedMinor }) => ({
        tender: deskTender,
        dueMinor,
        amountMinor,
        roundingMinor,
        changeMinor: tenderedMinor === null || tenderedMinor < amountMinor ? null : tenderedMinor - amountMinor,
      })),
    }
  }

  /**
   * `POST /reception/payments`: the orders locked in id order, a double tap answered with the first answer, each item's
   * outstanding re-read under the lock (above it 409 `NOTHING_DUE`), one `Payment` per tender with its parts and posting,
   * the status following the money, the audit, and the receipts last, because a number holds its row until commit (§6).
   */
  @Transactional()
  async record(body: RecordPaymentsDto): Promise<RecordedPaymentsDto> {
    const tx = this.txHost.tx
    const staff = this.staff()
    const tenders = this.roundedTenders(body)
    for (const tender of tenders)
      if (tender.tenderedMinor !== null && tender.tenderedMinor < tender.amountMinor)
        throw amountMismatch('What was tendered does not cover the sum.')
    const parts = await tx.orderDuePart.findMany({
      where: { id: { in: [...new Set(body.items.map((item) => item.duePartId))] }, deletedAt: null },
      select: { id: true, orderId: true },
    })
    if (parts.length !== new Set(body.items.map((item) => item.duePartId)).size)
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'A due part was not found.')
    const orderIds = [...new Set(parts.map((part) => part.orderId))]
    await this.orders.lockOrders(tx, orderIds)
    const replay = await this.replayOf(tx, body.clientRequestId)
    if (replay) return replay
    if (!(await this.company.isComplete(tx)))
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.COMPANY_INCOMPLETE,
        'Fill in the company details and the number series first.',
      )
    const payerId = await this.onePayer(tx, orderIds)
    const allocated = allocateItems(body.items, await this.sharesInDisplayOrder(tx, orderIds))
    if (!allocated) throw nothingDue()
    const now = new Date()
    const slices = splitAcrossTenders(
      allocated,
      tenders.map((tender) => tender.dueMinor),
    )
    const payments = []
    for (const tender of tenders)
      payments.push(
        await tx.payment.create({
          data: {
            centreId: this.centre().id,
            customerProfileId: payerId,
            recordedByStaffId: staff.staffMemberId,
            tender: tender.tender,
            status: PaymentStatus.paid,
            amountMinor: tender.amountMinor,
            roundingMinor: tender.roundingMinor,
            tenderedMinor: tender.tenderedMinor,
            currency: this.centre().currency,
            testMode: false,
            clientRequestId: body.clientRequestId,
            paidAt: now,
            updatedBy: staff.userAccountId,
          },
        }),
      )
    for (const [index, payment] of payments.entries()) {
      const paymentParts = slices[index] ?? []
      await this.writeParts(tx, payment.id, paymentParts)
      await this.posting.settle(tx, payment, paymentParts, { kind: ActorKind.staff, staffId: staff.staffMemberId }, now)
      await this.audit.record(tx, {
        entityType: 'Payment',
        entityId: payment.id,
        oldValues: null,
        newValues: {
          tender: payment.tender,
          amountMinor: payment.amountMinor,
          roundingMinor: payment.roundingMinor,
          orderIds: [...new Set(paymentParts.map((part) => part.orderId))],
          bookingIds: [...new Set(paymentParts.flatMap((part) => (part.bookingId ? [part.bookingId] : [])))],
        },
        anchors: { customerProfileId: payerId },
      })
    }
    await this.settlement.syncPaid(
      tx,
      allocated.flatMap((part) => (part.bookingId ? [part.bookingId] : [])),
      { kind: ActorKind.staff, accountId: staff.userAccountId },
      now,
    )
    const answered = []
    for (const payment of payments)
      answered.push(this.mapper.mapRecordedToDto(payment, await this.billing.issueReceipt(tx, payment)))
    // In id order, as a replay reads them: a double tap gets the same answer.
    return { payments: answered.sort((x, y) => x.id.localeCompare(y.id)) }
  }

  async get(paymentId: string): Promise<DeskPaymentDto> {
    const row = await this.txHost.tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: DESK_PAYMENT_SELECT,
    })
    const staff = this.staff()
    return this.mapper.mapPaymentToDto(row, {
      mayReadNote: staff.canRefund || staff.role === StaffRoleEnum.CENTRE_ADMIN,
    })
  }

  @Transactional()
  async issueInvoice(paymentId: string, body: InvoiceRequestDto): Promise<BillingDocumentDto> {
    const tx = this.txHost.tx
    const document = await this.billing.issueInvoice(
      tx,
      { id: paymentId },
      {
        companyName: body.companyName,
        ico: body.ico,
        dic: body.dic ?? null,
        addressLines: body.addressLines,
      },
      { kind: ActorKind.staff },
    )
    return this.mapper.mapDocumentToDto(document)
  }

  private staff(): StaffAccess {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A desk payment needs a staff actor (Access.staff).')
    return staff
  }

  private centre() {
    const centre = this.centres.get()
    if (!centre) throw new Error('A desk payment needs a resolved centre.')
    return centre
  }

  /** Each tender as the drawer takes it: only cash rounds. A second tender of a kind would be the same `Payment`. */
  private roundedTenders(body: DeskPaymentPreviewReqDto): RoundedTender[] {
    if (new Set(body.tenders.map((tender) => tender.tender)).size !== body.tenders.length)
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.VALIDATION_FAILED,
        'Each tender can appear once in a payment.',
      )
    if (sumOf(body.items) !== sumOf(body.tenders))
      throw amountMismatch('The tenders do not add up to the items being paid.')
    return body.tenders.map((tender) => this.rounded(tender))
  }

  private rounded(tender: RecordPaymentTenderDto): RoundedTender {
    const cash = tender.tender === DeskTenderEnum.CASH
    if (!cash && tender.tenderedMinor !== undefined) throw amountMismatch('Only cash can be tendered above the sum.')
    const figures = cash
      ? roundCash(tender.amountMinor, this.centre().currency)
      : { amountMinor: tender.amountMinor, roundingMinor: 0 }
    if (figures.amountMinor === 0) throw amountMismatch('This sum rounds to nothing in cash.')
    return {
      deskTender: tender.tender,
      tender: cash ? Tender.cash : Tender.card_terminal,
      dueMinor: tender.amountMinor,
      ...figures,
      tenderedMinor: tender.tenderedMinor ?? null,
    }
  }

  /** The first answer of this request id, whole, whatever this repeat's body says. */
  private async replayOf(tx: TenantTx, clientRequestId: string): Promise<RecordedPaymentsDto | null> {
    const rows = await tx.payment.findMany({
      where: { clientRequestId },
      orderBy: { id: 'asc' },
      include: { documents: { where: { kind: 'receipt' } } },
    })
    if (rows.length === 0) return null
    return {
      payments: rows.map((row) => {
        const [receipt] = row.documents
        if (!receipt) throw new Error('A desk payment is born with its receipt.')
        return this.mapper.mapRecordedToDto(row, receipt)
      }),
    }
  }

  /** A survivor and its merged duplicates count as one payer; the survivor is who paid. Else 400. */
  private async onePayer(tx: TenantTx, orderIds: readonly string[]): Promise<string> {
    const orders = await tx.order.findMany({
      where: { id: { in: [...orderIds] } },
      select: { customerProfile: { select: { id: true, mergedIntoId: true } } },
    })
    const payers = new Set(orders.map(({ customerProfile }) => customerProfile.mergedIntoId ?? customerProfile.id))
    const [payerId] = payers
    if (payerId === undefined || payers.size !== 1)
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.VALIDATION_FAILED,
        'A payment can only cover one customer.',
      )
    return payerId
  }

  private async sharesInDisplayOrder(tx: TenantTx, orderIds: readonly string[]): Promise<OutstandingShare[]> {
    const rows = await this.ledger.outstandingRows(tx, { orderIds })
    return (await this.hydrate(tx, rows)).map(({ orderId, duePartId, bookingId, outstandingMinor }) => ({
      orderId,
      duePartId,
      bookingId,
      outstandingMinor,
    }))
  }

  /** The rows with the facts their line shows, the courts in display order (§18.5). */
  private async hydrate(tx: TenantTx, rows: readonly OutstandingShare[]): Promise<DueShare[]> {
    const bookingIds = rows.flatMap((row) => (row.bookingId === null ? [] : [row.bookingId]))
    const [bookings, parts] = await Promise.all([
      tx.booking.findMany({ where: { id: { in: [...new Set(bookingIds)] } }, select: SHARE_BOOKING_SELECT }),
      tx.orderDuePart.findMany({
        where: { id: { in: [...new Set(rows.map((row) => row.duePartId))] } },
        select: { id: true, purpose: true },
      }),
    ])
    const bookingOf = new Map(bookings.map((booking) => [booking.id, booking]))
    const purposeOf = new Map(parts.map((part) => [part.id, part.purpose]))
    const shares = rows.map((row): DueShare => {
      const booking = row.bookingId === null ? undefined : bookingOf.get(row.bookingId)
      return {
        orderId: row.orderId,
        duePartId: row.duePartId,
        bookingId: row.bookingId,
        outstandingMinor: row.outstandingMinor,
        purpose: purposeOf.get(row.duePartId) ?? DuePartPurpose.charge,
        booking: booking
          ? { startsAt: booking.startsAt, activityName: booking.activity.name, resourceName: booking.resource.name }
          : null,
      }
    })
    const time = (share: DueShare): number => share.booking?.startsAt.getTime() ?? 0
    return shares.sort((a, b) => time(a) - time(b) || (a.bookingId ?? '').localeCompare(b.bookingId ?? ''))
  }

  private async writeParts(tx: TenantTx, paymentId: string, parts: readonly AllocatedPart[]): Promise<void> {
    const centreId = this.centre().id
    await tx.paymentPart.createMany({
      data: parts.map((part) => ({
        centreId,
        paymentId,
        orderId: part.orderId,
        orderDuePartId: part.orderDuePartId,
        bookingId: part.bookingId,
        amountMinor: part.amountMinor,
      })),
    })
  }

  private async focusOf(
    tx: TenantTx,
    query: DeskDueQuery,
  ): Promise<{ profileId: string; bookingId: string | null; orderId: string | null }> {
    const asked = [query.customerId, query.bookingId, query.orderId].filter((id) => id !== undefined)
    if (asked.length !== 1)
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.VALIDATION_FAILED,
        'Ask about exactly one of a customer, a booking or an order.',
      )
    if (query.bookingId !== undefined) {
      const booking = await tx.booking.findUniqueOrThrow({
        where: { id: query.bookingId },
        select: { order: { select: { customerProfileId: true } } },
      })
      return { profileId: booking.order.customerProfileId, bookingId: query.bookingId, orderId: null }
    }
    if (query.orderId !== undefined) {
      const order = await tx.order.findUniqueOrThrow({
        where: { id: query.orderId },
        select: { customerProfileId: true },
      })
      return { profileId: order.customerProfileId, bookingId: null, orderId: query.orderId }
    }
    return { profileId: query.customerId ?? '', bookingId: null, orderId: null }
  }

  private async payerOf(tx: TenantTx, profileId: string): Promise<DeskCustomerRow> {
    const { mergedIntoId } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { mergedIntoId: true },
    })
    return tx.customerProfile.findUniqueOrThrow({
      where: { id: mergedIntoId ?? profileId },
      select: DESK_CUSTOMER_SELECT,
    })
  }

  private async mergedInto(tx: TenantTx, profileId: string): Promise<string[]> {
    const rows = await tx.customerProfile.findMany({ where: { mergedIntoId: profileId }, select: { id: true } })
    return rows.map((row) => row.id)
  }

  /** The bookings among the shares with a card use not yet confirmed. */
  private async awaitingCards(tx: TenantTx, shares: readonly DueShare[]): Promise<Set<string>> {
    const bookingIds = shares.flatMap((share) => (share.bookingId === null ? [] : [share.bookingId]))
    const uses = await tx.benefitCardUse.findMany({
      where: { bookingId: { in: [...new Set(bookingIds)] }, coveredMinor: null, deletedAt: null },
      select: { bookingId: true },
    })
    return new Set(uses.map((use) => use.bookingId))
  }
}
