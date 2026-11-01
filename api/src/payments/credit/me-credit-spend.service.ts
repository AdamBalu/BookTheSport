import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, Payment } from '../../../generated/prisma'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { BookingDepositService } from '../../booking/bookings/booking-deposit.service'
import { BookingSettlementService } from '../../booking/settlement/booking-settlement.service'
import { CompanyService } from '../../centre/company/company.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ownProfileId } from '../../customer/own-profile'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { BillingService } from '../../sales/billing/billing.service'
import { CreditService } from '../../sales/credit/credit.service'
import { CreditSpendService } from '../../sales/credit/credit-spend.service'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { OrdersService, protectingPaymentWhere } from '../../sales/orders/orders.service'
import { AllocatedPart } from '../../sales/payments/allocation'
import { OutstandingRow, TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { MY_PAYMENT_SELECT, PaymentMapper } from '../payment.mapper'
import { MyPaymentDto } from '../payments.dto'
import { PaymentsService } from '../payments.service'
import { CreditSpendReqDto } from './credit.dto'

const conflict = (code: ErrorCodeEnum, message: string, details?: string[]) =>
  new AppException(HttpStatus.CONFLICT, code, message, details)
const orderNotFound = () => new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'The order was not found.')

interface Caller {
  accountId: string
  profileId: string
}

/** The rows taken from the first on, up to the sum, one `Payment`'s parts per order: each order has its own receipt. */
function partsPerOrder(rows: readonly OutstandingRow[], amountMinor: number): AllocatedPart[][] {
  const orders = new Map<string, AllocatedPart[]>()
  let left = amountMinor
  for (const row of rows) {
    const taken = Math.min(left, row.outstandingMinor)
    if (taken === 0) break
    left -= taken
    orders.set(row.orderId, [
      ...(orders.get(row.orderId) ?? []),
      { orderId: row.orderId, orderDuePartId: row.duePartId, bookingId: row.bookingId, amountMinor: taken },
    ])
  }
  return [...orders.values()]
}

const sumOf = (parts: readonly AllocatedPart[]): number => parts.reduce((total, part) => total + part.amountMinor, 0)

/**
 * Credit drawn by the customer's own tap (credit design §2.4, §2.6, as corrected in the Credit plan). On a debt it is
 * `min(available, outstanding)`: settling a fee is what a deposit is for, and neither a staff block nor an activity's switch
 * stands in the way of clearing what is owed. On an unpaid order it is an online sale: a court not yet played is no debt, so
 * the deposit stays, and the block and the activity's switch hold. Nothing is ever drawn on its own (Q5). A different figure than the customer saw is 409 CREDIT_CHANGED [drawMinor]. Orders are locked first, then the credit
 * account, then the bookings by version, and the receipts come last (§6).
 */
@Injectable()
export class MeCreditSpendService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly company: CompanyService,
    private readonly orders: OrdersService,
    private readonly ledger: LedgerService,
    private readonly credit: CreditService,
    private readonly deposits: BookingDepositService,
    private readonly payments: PaymentsService,
    private readonly creditSpend: CreditSpendService,
    private readonly billing: BillingService,
    private readonly settlement: BookingSettlementService,
    private readonly mapper: PaymentMapper,
  ) {}

  /** `POST /me/orders/:orderId/credit-spend`: an unpaid booking, its courts in display order. 404 for anyone else's. */
  @Transactional()
  async spendOnOrder(orderId: string, body: CreditSpendReqDto): Promise<MyPaymentDto> {
    const tx = this.txHost.tx
    const caller = await this.caller(tx)
    if (caller === null) throw orderNotFound()
    await this.payments.assertOnlineAllowed(tx, caller.profileId)
    const merged = await tx.customerProfile.findMany({
      where: { mergedIntoId: caller.profileId },
      select: { id: true },
    })
    const owner = await tx.order.findFirst({
      where: { id: orderId, customerProfileId: { in: [caller.profileId, ...merged.map(({ id }) => id)] } },
      select: { id: true },
    })
    if (owner === null) throw orderNotFound()
    await this.lockOrders(tx, [orderId])
    if (!(await this.deposits.creditAcceptedOn(tx, orderId)))
      throw conflict(ErrorCodeEnum.PAYMENT_METHOD_UNAVAILABLE, 'This activity cannot be paid from credit.')
    const rows = await this.payableInDisplayOrder(tx, orderId)
    const [payment] = await this.spend(tx, caller, rows, body.expectedMinor, async (now) => {
      const { spendableMinor } = await this.deposits.spendableOnline(tx, caller.profileId, now)
      return spendableMinor
    })
    if (payment === undefined) throw new Error('A draw above 0 writes a payment.')
    return payment
  }

  /** `POST /me/debts/credit-spend`: over the very rows `owedPastDue` sums, oldest due first, so the block can clear (BKG-13). */
  @Transactional()
  async spendOnDebts(body: CreditSpendReqDto): Promise<MyPaymentDto[]> {
    const tx = this.txHost.tx
    const caller = await this.caller(tx)
    if (caller === null) throw conflict(ErrorCodeEnum.PROFILE_NOT_FOUND, 'You have no profile at this centre yet.')
    const now = new Date()
    const seen = await this.ledger.owedRows(tx, [caller.profileId], now)
    const orderIds = [...new Set(seen.map((row) => row.orderId))]
    await this.lockOrders(tx, orderIds)
    const rows = (await this.ledger.owedRows(tx, [caller.profileId], now))
      .filter((row) => orderIds.includes(row.orderId))
      .sort(
        (a, b) =>
          a.dueAt.getTime() - b.dueAt.getTime() ||
          a.orderId.localeCompare(b.orderId) ||
          a.duePartId.localeCompare(b.duePartId) ||
          (a.bookingId ?? '').localeCompare(b.bookingId ?? ''),
      )
    return this.spend(tx, caller, rows, body.expectedMinor, (at) => this.credit.available(tx, caller.profileId, at))
  }

  /** The orders in id order, with no gateway payment on its way over them: the same money could arrive twice. */
  private async lockOrders(tx: TenantTx, orderIds: readonly string[]): Promise<void> {
    await this.orders.lockOrders(tx, orderIds)
    const live = await tx.paymentPart.count({
      where: { orderId: { in: [...orderIds] }, payment: protectingPaymentWhere(new Date()) },
    })
    if (live > 0)
      throw conflict(
        ErrorCodeEnum.PAYMENT_IN_PROGRESS,
        'A payment for this order is in progress: finish or cancel it first.',
      )
  }

  /** What the customer can pay of the order, its courts in display order: a fee follows its court. */
  private async payableInDisplayOrder(tx: TenantTx, orderId: string): Promise<OutstandingRow[]> {
    const rows = await this.ledger.payableRows(tx, orderId)
    const courts = await tx.booking.findMany({
      where: { orderId },
      select: { id: true },
      orderBy: [{ resource: { sortOrder: 'asc' } }, { resourceId: 'asc' }],
    })
    const rankOf = (bookingId: string | null): number => courts.findIndex((court) => court.id === bookingId)
    return rows.sort((a, b) => rankOf(a.bookingId) - rankOf(b.bookingId) || a.duePartId.localeCompare(b.duePartId))
  }

  private async spend(
    tx: TenantTx,
    caller: Caller,
    rows: readonly OutstandingRow[],
    expectedMinor: number,
    spendableAt: (now: Date) => Promise<number>,
  ): Promise<MyPaymentDto[]> {
    const outstandingMinor = rows.reduce((total, row) => total + row.outstandingMinor, 0)
    if (outstandingMinor === 0) throw conflict(ErrorCodeEnum.NOTHING_DUE, 'Nothing is due on this any more.')
    if (!(await this.company.isComplete(tx)))
      throw conflict(ErrorCodeEnum.COMPANY_INCOMPLETE, 'Fill in the company details and the number series first.')
    const now = new Date()
    await this.credit.lock(tx, caller.profileId)
    const drawMinor = Math.min(await spendableAt(now), outstandingMinor)
    if (drawMinor !== expectedMinor)
      throw conflict(ErrorCodeEnum.CREDIT_CHANGED, 'What credit can pay has changed since it was shown.', [
        String(drawMinor),
      ])
    const perOrder = partsPerOrder(rows, drawMinor)
    const payments: Payment[] = []
    for (const parts of perOrder)
      payments.push(
        await this.creditSpend.spendOnline(tx, {
          profileId: caller.profileId,
          parts,
          amountMinor: sumOf(parts),
          actor: { kind: ActorKind.customer, staffId: null },
          updatedBy: caller.accountId,
          clientRequestId: null,
          paidAt: now,
        }),
      )
    await this.settlement.syncPaid(
      tx,
      perOrder.flat().flatMap((part) => (part.bookingId === null ? [] : [part.bookingId])),
      { kind: ActorKind.customer, accountId: caller.accountId },
      now,
    )
    for (const payment of payments) await this.billing.issueReceipt(tx, payment)
    const answers = await tx.payment.findMany({
      where: { id: { in: payments.map((payment) => payment.id) } },
      select: MY_PAYMENT_SELECT,
    })
    return payments.flatMap((payment) => {
      const row = answers.find((answer) => answer.id === payment.id)
      return row ? [this.mapper.mapMyPaymentToDto(row)] : []
    })
  }

  /** The caller's own live profile here; null without one. */
  private async caller(tx: TenantTx): Promise<Caller | null> {
    const centre = this.centres.get()
    if (!centre) throw new Error('A credit spend ran without a resolved centre.')
    const { subject } = this.actors.get()
    const profileId = await ownProfileId(tx, { subject, centreId: centre.id })
    if (profileId === null) return null
    const { id: accountId } = await tx.userAccount.findUniqueOrThrow({
      where: { keycloakSubject: subject },
      select: { id: true },
    })
    return { accountId, profileId }
  }
}
