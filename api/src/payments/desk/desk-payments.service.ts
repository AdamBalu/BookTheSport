import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import {
  ActorKind,
  DuePartPurpose,
  OrderLineKind,
  Payment,
  Prisma,
  ProductKind,
  Tender,
} from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffAccess } from '../../auth/authorization/staff-access.reader'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { BookingSettlementService } from '../../booking/settlement/booking-settlement.service'
import { addDays, instantAt, todayIn } from '../../catalogue/availability/local-time'
import { CompanyService } from '../../centre/company/company.service'
import { BillingDocumentDto } from '../../common/dto/billing-document.dto'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CodeGate } from '../../products/codes/code-gate.service'
import { VoucherSpendService } from '../../products/vouchers/voucher-spend'
import { BillingService } from '../../sales/billing/billing.service'
import { CreditService } from '../../sales/credit/credit.service'
import { CreditSpendService } from '../../sales/credit/credit-spend.service'
import { CreditTopUpsService } from '../../sales/credit/credit-top-ups.service'
import { roundCash } from '../../sales/ledger/cash-rounding'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { OrdersService } from '../../sales/orders/orders.service'
import { AllocatedPart, allocateItems, OutstandingShare, splitAcrossTenders } from '../../sales/payments/allocation'
import { PaidPayment, PaymentPostingService } from '../../sales/payments/payment-posting.service'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { requireModule } from '../../tenancy/require-module'
import { assertTopUpAmount } from '../credit/top-up-amount'
import {
  DeskDueDto,
  DeskDueQuery,
  DeskPaymentDto,
  DeskPaymentPreviewDto,
  DeskPaymentPreviewReqDto,
  DeskPreviewTenderReqDto,
  DeskTopUpDto,
  DeskTopUpReqDto,
  InvoiceRequestDto,
  OpenItemDto,
  OpenItemsQuery,
  RecordedPaymentsDto,
  RecordPaymentsDto,
} from './desk-payments.dto'
import { DeskTenderEnum, DeskTopUpTenderEnum } from './desk-payments.enum'
import {
  DESK_CUSTOMER_SELECT,
  DESK_PAYMENT_SELECT,
  DeskCustomerRow,
  DeskPaymentsMapper,
  DueShare,
} from './desk-payments.mapper'

/** The tenders a module answers for (centre modules design §7.3); cash and the terminal are always there. */
const TENDER_MODULES: Partial<Record<DeskTenderEnum, CentreModuleEnum>> = {
  [DeskTenderEnum.CREDIT]: CentreModuleEnum.CREDIT,
  [DeskTenderEnum.VOUCHER]: CentreModuleEnum.VOUCHERS,
}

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

const DESK_TENDERS: Record<DeskTenderEnum, Tender> = {
  [DeskTenderEnum.CASH]: Tender.cash,
  [DeskTenderEnum.CARD_TERMINAL]: Tender.card_terminal,
  [DeskTenderEnum.CREDIT]: Tender.credit,
  [DeskTenderEnum.VOUCHER]: Tender.voucher,
}

const sumOf = (rows: readonly { amountMinor: number }[]): number => rows.reduce((sum, row) => sum + row.amountMinor, 0)

const amountMismatch = (message: string) =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.PAYMENT_AMOUNT_MISMATCH, message)

/** One request id, one purchase. The sale route answers the same, before it writes anything. */
export const requestIdReused = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CONFLICT, 'This request id was already used for something else.')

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
    private readonly profiles: CustomerProfileLock,
    private readonly credit: CreditService,
    private readonly creditSpend: CreditSpendService,
    private readonly topUps: CreditTopUpsService,
    private readonly codes: CodeGate,
    private readonly vouchers: VoucherSpendService,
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
      creditAvailableMinor:
        payer.anonymisedAt === null && centre.modules.credit
          ? await this.credit.available(tx, payer.id, new Date())
          : null,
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

  /**
   * The rounded figures and the change: the server's arithmetic, so the client computes nothing that counts (XC-8). An
   * item naming a due part asks no more than is outstanding, as the recording refuses it (409 `NOTHING_DUE`, breaker S3);
   * a sale previews before its due part exists, so the product's id stands in and only its sum counts. An id that is
   * neither a due part nor a product → 404, as the recording answers it.
   */
  async preview(body: DeskPaymentPreviewReqDto): Promise<DeskPaymentPreviewDto> {
    const tx = this.txHost.tx
    // The tenders first (a module that is off, the sums), as the recording refuses them before it reads a due part.
    const tenders = this.roundedTenders(body)
    const ids = [...new Set(body.items.map((item) => item.duePartId))]
    const parts = await tx.orderDuePart.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true, orderId: true },
    })
    const known = new Set(parts.map((part) => part.id))
    const standIns = ids.filter((id) => !known.has(id))
    if (
      standIns.length > 0 &&
      (await tx.product.count({ where: { id: { in: standIns }, deletedAt: null } })) !== standIns.length
    )
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'A due part was not found.')
    if (parts.length > 0) {
      const items = body.items.filter((item) => known.has(item.duePartId))
      const orderIds = [...new Set(parts.map((part) => part.orderId))]
      if (!allocateItems(items, await this.sharesInDisplayOrder(tx, orderIds))) throw nothingDue()
    }
    return {
      totalMinor: sumOf(body.items),
      tenders: tenders.map(({ deskTender, dueMinor, amountMinor, roundingMinor, tenderedMinor }) => ({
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
   * A voucher's code goes through the gate after the replay, so a double tap on a voucher just emptied answers the first
   * answer, and a wrong code is counted by `CodeRoute` once this has rolled back.
   */
  @Transactional()
  async record(body: RecordPaymentsDto, ip: string): Promise<RecordedPaymentsDto> {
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
    const replay = await this.replayOf(
      tx,
      body.clientRequestId,
      parts.map((part) => part.id),
    )
    if (replay) return replay
    await this.assertCompanyComplete(tx)
    const payerId = await this.onePayer(tx, orderIds)
    if (tenders.some((tender) => tender.tender === Tender.credit)) {
      await this.assertCreditUsable(tx, payerId)
      // Credit before the voucher, whatever order the tenders came in, as every path that takes both.
      await this.credit.lock(tx, payerId)
    }
    await this.assertTendersBuyThis(tx, orderIds, tenders)
    const voucherId = await this.voucherOf(tx, body, ip)
    const allocated = allocateItems(body.items, await this.sharesInDisplayOrder(tx, orderIds))
    if (!allocated) throw nothingDue()
    const now = new Date()
    const slices = splitAcrossTenders(
      allocated,
      tenders.map((tender) => tender.dueMinor),
    )
    const payments = []
    for (const [index, tender] of tenders.entries()) {
      const paymentParts = slices[index] ?? []
      const taken = {
        profileId: payerId,
        parts: paymentParts,
        amountMinor: tender.amountMinor,
        actor: { kind: ActorKind.staff, staffId: staff.staffMemberId },
        updatedBy: staff.userAccountId,
        clientRequestId: body.clientRequestId,
        testMode: false,
        paidAt: now,
      }
      const payment = await this.take(tx, tender, taken, voucherId)
      await this.auditCreated(tx, payment, paymentParts)
      payments.push(payment)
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

  /**
   * `POST /reception/customers/:customerId/credit/top-ups` (credit design §2.3): a write about a person, so the live
   * profile rule applies, unlike taking money for an order. The request's id is locked first, because a new order leaves a
   * double tap nothing else to wait on. Charge, then the money, in one transaction: order T ends at 0. A whole unit never
   * rounds in cash, so no rounding is reachable from here.
   */
  @Transactional()
  async topUp(customerId: string, body: DeskTopUpReqDto): Promise<DeskTopUpDto> {
    const tx = this.txHost.tx
    const staff = this.staff()
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`desk-top-up:${body.clientRequestId}`}, 0))`
    const replay = await tx.payment.findFirst({
      where: { clientRequestId: body.clientRequestId, customerProfileId: customerId },
      select: { id: true },
    })
    if (replay) return this.topUpAnswer(replay.id, customerId)
    await this.profiles.share(tx, customerId)
    assertTopUpAmount(await this.credit.rules(tx), body.amountMinor, this.centre().currency)
    await this.assertCompanyComplete(tx)
    const now = new Date()
    const actor = { kind: ActorKind.staff, staffId: staff.staffMemberId }
    const order = await this.topUps.create(tx, {
      profileId: customerId,
      amountMinor: body.amountMinor,
      createdByStaffId: staff.staffMemberId,
      updatedBy: staff.userAccountId,
      now,
    })
    await this.topUps.charge(tx, { ...order, profileId: customerId, amountMinor: body.amountMinor }, actor, now)
    const parts = [
      { orderId: order.orderId, orderDuePartId: order.duePartId, bookingId: null, amountMinor: body.amountMinor },
    ]
    const payment = await this.posting.recordPaid(tx, {
      tender: body.tender === DeskTopUpTenderEnum.CASH ? Tender.cash : Tender.card_terminal,
      profileId: customerId,
      parts,
      amountMinor: body.amountMinor,
      roundingMinor: 0,
      tenderedMinor: null,
      actor,
      updatedBy: staff.userAccountId,
      clientRequestId: body.clientRequestId,
      testMode: false,
      paidAt: now,
    })
    await this.auditCreated(tx, payment, parts)
    await this.billing.issueReceipt(tx, payment)
    return this.topUpAnswer(payment.id, customerId)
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

  /**
   * Passes design §17 call 8: a voucher buys no product and no credit, and credit buys no voucher, each of which would turn
   * a value with its own rules into a bearer one. Reachable when a product's charge stands open at the desk.
   */
  private async assertTendersBuyThis(
    tx: TenantTx,
    orderIds: readonly string[],
    tenders: readonly RoundedTender[],
  ): Promise<void> {
    const paidWith = (tender: Tender) => tenders.some((row) => row.tender === tender)
    if (!paidWith(Tender.voucher) && !paidWith(Tender.credit)) return
    const lines = await tx.orderLine.findMany({
      where: {
        orderId: { in: [...orderIds] },
        kind: { in: [OrderLineKind.product, OrderLineKind.credit_top_up] },
      },
      select: { kind: true, product: { select: { kind: true } } },
    })
    const refused =
      (paidWith(Tender.voucher) && lines.length > 0) ||
      (paidWith(Tender.credit) && lines.some((line) => line.product?.kind === ProductKind.gift_voucher))
    if (refused)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.PAYMENT_METHOD_UNAVAILABLE,
        'This tender cannot pay for this.',
      )
  }

  /** The voucher a payment names, through the gate; a code on any other tender, or none on a voucher, is 400. */
  private async voucherOf(tx: TenantTx, body: RecordPaymentsDto, ip: string): Promise<string | null> {
    if (body.tenders.some((tender) => tender.tender !== DeskTenderEnum.VOUCHER && tender.code !== undefined))
      throw new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.VALIDATION_FAILED, 'Only a voucher takes a code.')
    const tender = body.tenders.find((row) => row.tender === DeskTenderEnum.VOUCHER)
    if (!tender) return null
    if (tender.code === undefined)
      throw new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.VALIDATION_FAILED, 'A voucher needs its code.')
    const staffId = this.staff().staffMemberId
    return (await this.codes.voucherFor(tx, tender.code, { customerProfileId: null, ip, staffId })).id
  }

  private async take(
    tx: TenantTx,
    tender: RoundedTender,
    taken: Omit<PaidPayment, 'tender' | 'roundingMinor' | 'tenderedMinor'>,
    voucherId: string | null,
  ): Promise<Payment> {
    if (tender.tender === Tender.credit) return this.creditSpend.spend(tx, taken)
    if (tender.tender === Tender.voucher) {
      if (voucherId === null) throw new Error('A voucher tender passed the gate first.')
      return this.vouchers.spend(tx, voucherId, taken)
    }
    return this.posting.recordPaid(tx, {
      ...taken,
      tender: tender.tender,
      roundingMinor: tender.roundingMinor,
      tenderedMinor: tender.tenderedMinor,
    })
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

  private async topUpAnswer(paymentId: string, customerId: string): Promise<DeskTopUpDto> {
    return { payment: await this.get(paymentId), balanceMinor: await this.credit.balance(this.txHost.tx, customerId) }
  }

  async assertCompanyComplete(tx: TenantTx): Promise<void> {
    if (!(await this.company.isComplete(tx)))
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.COMPANY_INCOMPLETE,
        'Fill in the company details and the number series first.',
      )
  }

  /** An anonymised person's balance stands apart from the desk (credit design §4, §8.3). */
  private async assertCreditUsable(tx: TenantTx, payerId: string): Promise<void> {
    const { anonymisedAt } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: payerId },
      select: { anonymisedAt: true },
    })
    if (anonymisedAt !== null)
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.CREDIT_UNAVAILABLE,
        'This customer was anonymised, so their credit cannot be used.',
      )
  }

  private async auditCreated(
    tx: TenantTx,
    payment: { id: string; tender: Tender; amountMinor: number; roundingMinor: number; customerProfileId: string },
    parts: readonly AllocatedPart[],
  ): Promise<void> {
    await this.audit.record(tx, {
      entityType: 'Payment',
      entityId: payment.id,
      oldValues: null,
      newValues: {
        tender: payment.tender,
        amountMinor: payment.amountMinor,
        roundingMinor: payment.roundingMinor,
        orderIds: [...new Set(parts.map((part) => part.orderId))],
        bookingIds: [...new Set(parts.flatMap((part) => (part.bookingId ? [part.bookingId] : [])))],
      },
      anchors: { customerProfileId: payment.customerProfileId },
    })
  }

  /** Each tender as the drawer takes it: only cash rounds. A second tender of a kind would be the same `Payment`. */
  private roundedTenders(body: DeskPaymentPreviewReqDto): RoundedTender[] {
    for (const { tender } of body.tenders) {
      const module = TENDER_MODULES[tender]
      if (module !== undefined) requireModule(this.centre().modules, module)
    }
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

  private rounded(tender: DeskPreviewTenderReqDto): RoundedTender {
    const cash = tender.tender === DeskTenderEnum.CASH
    if (!cash && tender.tenderedMinor !== undefined) throw amountMismatch('Only cash can be tendered above the sum.')
    const figures = cash
      ? roundCash(tender.amountMinor, this.centre().currency)
      : { amountMinor: tender.amountMinor, roundingMinor: 0 }
    if (figures.amountMinor === 0) throw amountMismatch('This sum rounds to nothing in cash.')
    return {
      deskTender: tender.tender,
      tender: DESK_TENDERS[tender.tender],
      dueMinor: tender.amountMinor,
      ...figures,
      tenderedMinor: tender.tenderedMinor ?? null,
    }
  }

  /**
   * The first answer of this request id, whole, whatever this repeat's sums say. An id spent on other due parts is no
   * repeat: answering it would read as paid while nothing was taken, and for a sale deliver with no money, so it is 409.
   */
  async replayOf(
    tx: TenantTx,
    clientRequestId: string,
    duePartIds: readonly string[],
  ): Promise<RecordedPaymentsDto | null> {
    const rows = await tx.payment.findMany({
      where: { clientRequestId },
      orderBy: { id: 'asc' },
      include: { documents: { where: { kind: 'receipt' } }, parts: { select: { orderDuePartId: true } } },
    })
    if (rows.length === 0) return null
    const paid = new Set(rows.flatMap((row) => row.parts.map((part) => part.orderDuePartId)))
    if (!duePartIds.every((id) => paid.has(id))) throw requestIdReused()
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
