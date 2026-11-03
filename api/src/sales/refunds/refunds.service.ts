import { HttpStatus, Injectable } from '@nestjs/common'

import {
  ActorKind,
  BookingOrigin,
  BookingStatus,
  DuePartPurpose,
  LedgerAccountKind,
  LedgerTransactionKind,
  OrderLineKind,
  Payment,
  PaymentStatus,
  Prisma,
  Refund,
  RefundReason,
  RefundStatus,
  RefundTarget,
  Tender,
} from '../../../generated/prisma'
import { LocalDate, localPartsOf, toLocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { BillingService } from '../billing/billing.service'
import { CreditService } from '../credit/credit.service'
import { addSpent, CreditTopUpsService, TestDrawsSpent } from '../credit/credit-top-ups.service'
import { roundCash } from '../ledger/cash-rounding'
import { LedgerService } from '../ledger/ledger.service'
import {
  accountRefOf,
  adjustmentEntries,
  creditSpendEntries,
  EntryDraft,
  LedgerActor,
  paymentEntries,
  tenderPosting,
} from '../ledger/posting'
import { voucherRedeemEntries } from '../ledger/product-postings'
import { DEBT_SEQ_FROM } from '../orders/orders.service'
import { RefundInitiator, RefundRequest, RefundSplit, TenantTx } from '../settlement/settlement.port'
import {
  capToShares,
  DEAD_VOUCHER_MONEY,
  IMPORTED_MONEY,
  mayServe,
  RefundMoney,
  RefundSlice,
  RefundWalk,
  RemainingPart,
  ShareCap,
  splitByTender,
  tenderRefund,
  walkParts,
} from './refund-split'
import { RefundContext, RefundHolder, RefundWriter } from './refund-writer.service'

export type { ShareCap } from './refund-split'

/** A booking still taking place: a refund on it reopens what is owed, rather than writing the charge down (§2.7). */
const ACTIVE: readonly BookingStatus[] = [
  BookingStatus.confirmed_unpaid,
  BookingStatus.confirmed_paid,
  BookingStatus.checked_in,
]

/**
 * Whether a refund's share reopens what it paid rather than being written down (§2.7). A booking still taking place owes
 * its charge again; a fee is over and is written down. A debt the import loaded is owed again whatever the booking's
 * stored status: the money went back, and a write-down would forgive a debt that was never revenue here (review 2,
 * finding 2). Native played bookings keep the write-down.
 */
const reopens = (share: { purpose: DuePartPurpose; importedDebt: boolean }, active: boolean): boolean =>
  share.importedDebt || (active && share.purpose !== DuePartPurpose.fee)

const refundKey = (paymentId: string | null, orderDuePartId: string | null, bookingId: string | null): string =>
  [paymentId ?? '', orderDuePartId ?? '', bookingId ?? ''].join('|')

/** A refund's entries on due parts: what the walk subtracts. */
const REFUND_TAKES = {
  paymentId: true,
  ledgerTransaction: {
    select: {
      entries: {
        where: { orderDuePartId: { not: null } },
        select: { orderDuePartId: true, bookingId: true, amountMinor: true },
      },
    },
  },
} satisfies Prisma.RefundSelect

/** What the refunds' own entries took from each due part and booking. */
const takenByRefunds = (
  refunds: readonly Prisma.RefundGetPayload<{ select: typeof REFUND_TAKES }>[],
): Map<string, number> => {
  const taken = new Map<string, number>()
  for (const { paymentId, ledgerTransaction } of refunds)
    for (const entry of ledgerTransaction.entries) {
      const key = refundKey(paymentId, entry.orderDuePartId, entry.bookingId)
      taken.set(key, (taken.get(key) ?? 0) + Number(entry.amountMinor))
    }
  return taken
}

/** Who the money goes to, read once per order, and whether the order is a top-up (credit design §2.7). */
interface RefundDestination extends RefundHolder {
  topUp: boolean
}

/** The manual route's request (payments design §2.7), on behalf of a staff member. */
export interface ManualRefundRequest extends RefundContext {
  paymentId: string
  amountMinor: number
  clientRequestId: string
}

/** Who ends a gateway refund, and when: the worker, or a person resolving it. */
export interface RefundOutcomePosting {
  actor: LedgerActor
  updatedBy: string | null
  now: Date
}

/** System refunds write nothing down (`requestSystemForPayment`), so a top-up's has no credit to give back. */
const SYSTEM_REASONS: readonly RefundReason[] = [RefundReason.payment_too_late, RefundReason.surplus]

/** Money never returns to something that can't spend it (passes design §5): past its date or voided, it goes to credit. */
const moneyOf = (
  payment: { tender: Tender; giftVoucher: { validUntil: Date | null; voidedAt: Date | null } | null },
  today: LocalDate | null,
): RefundMoney => {
  const { tender, giftVoucher } = payment
  if (tender !== Tender.voucher || giftVoucher === null || today === null) return tender
  const past = giftVoucher.validUntil !== null && toLocalDate(giftVoucher.validUntil) < today
  return past || giftVoucher.voidedAt !== null ? DEAD_VOUCHER_MONEY : tender
}

const sumOf = (rows: readonly RemainingPart[]): number => rows.reduce((sum, part) => sum + part.remainingMinor, 0)

const isVoucherMoney = ({ tender }: RemainingPart): boolean =>
  tender === Tender.voucher || tender === DEAD_VOUCHER_MONEY

const partition = <T>(rows: readonly T[], test: (row: T) => boolean): [T[], T[]] => [
  rows.filter((row) => test(row)),
  rows.filter((row) => !test(row)),
]

/** `bookingId` null is a holding's money, on an order with no booking (passes design §8.4). */
/** The tenders that can settle something with test money and be undone: a voucher or a pass is its own thing, not money. */
const VOIDABLE_TENDERS: readonly Tender[] = [Tender.gateway, Tender.credit]

/** A top-up voids itself (credit design §2.9); a holding's sale goes through `TestHoldingVoids`, which decides it whole. */
const NOT_VOIDED_LINES: readonly OrderLineKind[] = [OrderLineKind.credit_top_up, OrderLineKind.product]

type TestPayment = Pick<Payment, 'id' | 'tender' | 'giftVoucherId'> & {
  customerProfile: { id: string; mergedIntoId: string | null }
}

/** What the switch took back from courts and debts: what `GET .../mode/preview` counts, and `syncPaid`'s bookings. */
interface TestPaymentsVoided {
  voidedMinor: number
  voidedCount: number
  courtBookingIds: string[]
  debtCount: number
  bookingIds: string[]
}

type BookingTimes = Map<string, { startsAt: Date; endsAt: Date }>

/** A court still to come: not ended, not started. A part on no booking, or one already played, is not. */
const toCome = (part: RemainingPart, timeOf: BookingTimes, now: Date): boolean => {
  const time = part.bookingId === null ? undefined : timeOf.get(part.bookingId)
  return time !== undefined && ACTIVE.includes(part.bookingStatus ?? BookingStatus.cancelled) && time.startsAt > now
}

interface UndonePart {
  orderId: string
  orderDuePartId: string
  bookingId: string | null
  amountMinor: number
}

const drawerOf = ({ customerProfile }: Pick<TestPayment, 'customerProfile'>): string =>
  customerProfile.mergedIntoId ?? customerProfile.id

/** The payment's own posting with opposite signs: each tender's money goes back where it came from. */
const undoneEntries = (payment: TestPayment, undone: readonly UndonePart[], amountMinor: number): EntryDraft[] => {
  const { giftVoucherId } = payment
  if (payment.tender === Tender.credit) return creditSpendEntries(drawerOf(payment), undone)
  if (payment.tender !== Tender.voucher)
    return paymentEntries({ tender: payment.tender, amountMinor: 0 - amountMinor, roundingMinor: 0 }, undone)
  if (giftVoucherId === null) throw new Error('A voucher payment names its voucher.')
  return voucherRedeemEntries(giftVoucherId, undone)
}

type RefundAsk = Pick<RefundRequest, 'orderId' | 'amountMinor' | 'target' | 'initiator'> & { bookingId: string | null }

/** One request, several rows, one unique key: the first row holds the id, a replay reads them all by its prefix. */
const sliceRequestId = (clientRequestId: string, index: number): string =>
  index === 0 ? clientRequestId : `${clientRequestId}:${String(index)}`

/**
 * The refund's ledger side (PAY-3, XC-11, payments design §2.7): it walks the settled money newest first, writes one
 * `Refund` per payment, order and booking and posts each in the caller's transaction. Never a gateway call: a gateway
 * refund stays `pending` for the worker (`RefundSender`). A credit note is issued separately, last in the transaction, because its
 * number's row stays locked until commit (§6).
 */
@Injectable()
export class RefundsService {
  constructor(
    private readonly ledger: LedgerService,
    private readonly billing: BillingService,
    private readonly topUps: CreditTopUpsService,
    private readonly writer: RefundWriter,
    private readonly credit: CreditService,
  ) {}

  /**
   * The walk over one booking's money, newest first, and imported money last, as the oldest (data-migration design §7.4).
   * Voucher money comes after the rest, however it was paid, so the card gets its money first and a fee stays on the
   * voucher (passes design §5, G-V11): a voucher's `Payment` can even be the later row of one instant.
   * It never assumes every settled crown has a `Payment`: a benefit card's settlement is the provider's money, so it is
   * `unbackedMinor` and never refunded.
   */
  async split(tx: TenantTx, req: { bookingId: string; amountMinor: number }): Promise<RefundWalk> {
    const remaining = await this.remainingOf(tx, { bookingId: req.bookingId })
    const [vouchers, others] = partition(remaining, isVoucherMoney)
    return walkParts([...others, ...vouchers, ...(await this.importedOf(tx, req.bookingId))], req.amountMinor)
  }

  async splitByTender(tx: TenantTx, req: { bookingId: string; amountMinor: number }): Promise<RefundSplit> {
    return splitByTender(req.amountMinor === 0 ? [] : (await this.split(tx, req)).slices)
  }

  /** Whether `request` would serve this now; read-only (`canRefund`, payments design §2.7). */
  async canRequest(tx: TenantTx, req: RefundAsk): Promise<boolean> {
    return req.amountMinor === 0 || (await this.plan(tx, req)) !== null
  }

  /** `SETTLEMENT.refund`: the amount goes back to the target, or nothing is written and the caller refuses. */
  async request(
    tx: TenantTx,
    req: RefundAsk & Omit<RefundRequest, keyof RefundAsk> & { clientRequestId?: string },
    actor: LedgerActor,
  ): Promise<'done' | 'unsupported'> {
    if (req.amountMinor === 0) return 'done'
    await this.lockVoucherMoney(tx, { orderId: req.orderId })
    const plan = await this.plan(tx, req)
    if (plan === null) return 'unsupported'
    const context = { ...req, actor, now: new Date() }
    const { clientRequestId } = req
    for (const [index, slice] of plan.walk.slices.entries())
      await this.writer.write(
        tx,
        slice,
        plan.destination,
        context,
        clientRequestId === undefined ? null : sliceRequestId(clientRequestId, index),
      )
    return 'done'
  }

  /** What these bookings could still send back, as `split` reads it, imported money included (centre modules design §5). */
  async remainingOnBookings(
    tx: TenantTx,
    bookings: readonly { id: string; origin: BookingOrigin }[],
  ): Promise<RemainingPart[]> {
    const parts = await this.remainingOf(tx, { bookingId: { in: bookings.map(({ id }) => id) } })
    for (const { id, origin } of bookings)
      if (origin !== BookingOrigin.native) parts.push(...(await this.importedOf(tx, id)))
    return parts
  }

  /** What an order's money with no booking still has: a holding's (passes design §8.4). */
  async refundableOfOrder(tx: TenantTx, orderId: string): Promise<number> {
    const parts = await this.remainingOf(tx, { orderId, bookingId: null })
    return parts.reduce((sum, part) => sum + part.remainingMinor, 0)
  }

  /** That money by tender, as a void's dialog shows it. Read-only. */
  async splitOfOrder(tx: TenantTx, req: { orderId: string; amountMinor: number }): Promise<RefundSplit> {
    return splitByTender((await this.walkOf(tx, { ...req, bookingId: null })).slices)
  }

  /**
   * `POST /payments/:paymentId/refunds` (§2.7). The caller locked the payment's orders. Above what is refundable is 409
   * `REFUND_TOO_LARGE [refundableMinor]`; a target that cannot serve it is 409 `REFUND_UNAVAILABLE`. The bookings it
   * reopens come back for the caller's `syncPaid`, since sales never imports booking.
   */
  async requestForPayment(
    tx: TenantTx,
    req: ManualRefundRequest,
  ): Promise<{ refunds: Refund[]; reopenedBookingIds: string[] }> {
    await this.lockVoucherMoney(tx, { paymentId: req.paymentId })
    const { slices } = walkParts(await this.refundableParts(tx, req), req.amountMinor)
    const realMinor = await this.realLeftOfTestCredit(tx, slices)
    if (realMinor !== null)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.REFUND_TEST_MONEY,
        'This payment was made in test mode with test money, so only what was real money can go back to credit.',
        [String(realMinor)],
      )
    const destinations = new Map<string, RefundDestination>()
    for (const orderId of new Set(slices.map((slice) => slice.orderId)))
      destinations.set(orderId, await this.servableDestination(tx, orderId, slices, req.target))
    const refunds: Refund[] = []
    const reopenedBookingIds = new Set<string>()
    for (const [index, slice] of slices.entries()) {
      const destination = destinations.get(slice.orderId)
      if (destination === undefined) throw new Error('Every slice has its destination.')
      refunds.push(await this.writer.write(tx, slice, destination, req, sliceRequestId(req.clientRequestId, index)))
      const active = slice.bookingStatus !== null && ACTIVE.includes(slice.bookingStatus)
      await this.writeDownForRefund(
        tx,
        { id: slice.orderId, bookingId: slice.bookingId },
        slice.shares.filter((share) => !reopens(share, active)),
        req,
        destination,
      )
      if (active && slice.bookingId !== null) reopenedBookingIds.add(slice.bookingId)
    }
    return { refunds, reopenedBookingIds: [...reopenedBookingIds] }
  }

  /**
   * Going live: test money stops paying for what is real (credit design §2.9, payments design §5.3). A court still to come
   * or a debt settled by a test gateway payment goes back to owing, and so does a court still to come drawn from credit,
   * whose credit comes back first for the top-ups' walk to void what of it was test money. Credit that paid a debt stays
   * spent (worked example H), and a court already played paid for no live booking; both go in `spent`, for that walk.
   * Nothing is cancelled: the bookings stand, unpaid, for the caller's `syncPaid`. Test documents stay as they are. A stamp
   * takes a payment out of the refund walk.
   */
  async voidTestPayments(
    tx: TenantTx,
    actor: LedgerActor,
    now: Date,
    spent: TestDrawsSpent,
  ): Promise<TestPaymentsVoided> {
    const payments = await tx.payment.findMany({
      where: {
        status: PaymentStatus.paid,
        testMode: true,
        testCreditVoidedAt: null,
        tender: { in: [...VOIDABLE_TENDERS] },
        parts: { none: { order: { lines: { some: { kind: { in: [...NOT_VOIDED_LINES] } } } } } },
      },
      select: {
        id: true,
        tender: true,
        giftVoucherId: true,
        paidAt: true,
        customerProfile: { select: { id: true, mergedIntoId: true } },
        parts: { select: { orderId: true } },
      },
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
    })
    await this.lockOrdersOf(tx, payments)
    const remaining = await this.remainingOf(tx, { paymentId: { in: payments.map((payment) => payment.id) } })
    const timeOf = await this.timesOf(tx, remaining)
    let voidedMinor = 0
    let voidedCount = 0
    const courtIds = new Set<string>()
    const debts = new Map<string, string | null>()
    for (const payment of payments) {
      const mine = remaining.filter((part) => part.paymentId === payment.id)
      const courts = mine.filter((part) => toCome(part, timeOf, now))
      if (payment.tender === Tender.credit) addSpent(spent, drawerOf(payment), sumOf(mine) - sumOf(courts))
      const owed = mine.filter((part) => {
        if (payment.tender !== Tender.gateway || courts.includes(part)) return false
        const time = part.bookingId === null ? undefined : timeOf.get(part.bookingId)
        const playedBeforePaid = time !== undefined && payment.paidAt !== null && time.endsAt <= payment.paidAt
        return part.purpose === DuePartPurpose.fee || playedBeforePaid
      })
      if (courts.length + owed.length === 0) continue
      voidedMinor += await this.postVoid(tx, payment, [...courts, ...owed], actor, now)
      voidedCount += 1
      await tx.payment.update({ where: { id: payment.id }, data: { testCreditVoidedAt: now } })
      for (const { bookingId } of courts) if (bookingId !== null) courtIds.add(bookingId)
      for (const { orderDuePartId, bookingId } of owed) debts.set(`${orderDuePartId}|${bookingId ?? ''}`, bookingId)
    }
    const debtBookingIds = [...debts.values()].flatMap((bookingId) => (bookingId === null ? [] : [bookingId]))
    return {
      voidedMinor,
      voidedCount,
      courtBookingIds: [...courtIds],
      debtCount: debts.size,
      bookingIds: [...new Set([...courtIds, ...debtBookingIds])],
    }
  }

  /**
   * The money on a sale's order at the switch: what these test payments still have on it, each, and what else has, which is
   * what decides whether its holding can be voided whole (`TestHoldingVoids`). The caller locked the order.
   */
  async testSaleMoneyOf(
    tx: TenantTx,
    paymentIds: readonly string[],
    orderId: string,
  ): Promise<{ testMinor: Map<string, number>; besideMinor: number }> {
    const [test, beside] = partition(await this.remainingOf(tx, { orderId }), (part) =>
      paymentIds.includes(part.paymentId ?? ''),
    )
    const testMinor = new Map<string, number>()
    for (const { paymentId, remainingMinor } of test)
      if (paymentId !== null) testMinor.set(paymentId, (testMinor.get(paymentId) ?? 0) + remainingMinor)
    return { testMinor, besideMinor: sumOf(beside) }
  }

  /**
   * Up to `amountMinor` of a test payment taken back from its order, against `gateway_clearing` or onto the balance a draw
   * came from, and the stamp that takes all of the payment out of the refund walk: what is left of it stays settled, on what
   * was already played.
   */
  async voidTestSale(
    tx: TenantTx,
    paymentId: string,
    amountMinor: number,
    actor: LedgerActor,
    now: Date,
  ): Promise<number> {
    const payment = await tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: {
        id: true,
        tender: true,
        giftVoucherId: true,
        customerProfile: { select: { id: true, mergedIntoId: true } },
      },
    })
    let left = amountMinor
    const parts = (await this.remainingOf(tx, { paymentId })).flatMap((part): RemainingPart[] => {
      const remainingMinor = Math.min(left, part.remainingMinor)
      left -= remainingMinor
      return remainingMinor === 0 ? [] : [{ ...part, remainingMinor }]
    })
    const voidedMinor = parts.length === 0 ? 0 : await this.postVoid(tx, payment, parts, actor, now)
    await tx.payment.update({ where: { id: paymentId }, data: { testCreditVoidedAt: now } })
    return voidedMinor
  }

  /**
   * A voucher bought with test money stops paying for what is to come (credit design §2.9): each draw on a court still to
   * come goes back on the voucher, and that booking owes. A court already played stays settled. Every draw is stamped, also
   * one with nothing to return, so no later refund can turn that money into credit. The caller holds the voucher's lock.
   */
  async voidTestVoucherDraws(
    tx: TenantTx,
    voucherId: string,
    actor: LedgerActor,
    now: Date,
  ): Promise<{ bookingIds: string[] }> {
    const payments = await tx.payment.findMany({
      where: {
        status: PaymentStatus.paid,
        tender: Tender.voucher,
        giftVoucherId: voucherId,
        testCreditVoidedAt: null,
      },
      select: {
        id: true,
        tender: true,
        giftVoucherId: true,
        customerProfile: { select: { id: true, mergedIntoId: true } },
        parts: { select: { orderId: true } },
      },
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
    })
    await this.lockOrdersOf(tx, payments)
    const remaining = await this.remainingOf(tx, { paymentId: { in: payments.map((payment) => payment.id) } })
    const timeOf = await this.timesOf(tx, remaining)
    const bookingIds = new Set<string>()
    for (const payment of payments) {
      const courts = remaining.filter((part) => part.paymentId === payment.id && toCome(part, timeOf, now))
      if (courts.length > 0) await this.postVoid(tx, payment, courts, actor, now)
      await tx.payment.update({ where: { id: payment.id }, data: { testCreditVoidedAt: now } })
      for (const { bookingId } of courts) if (bookingId !== null) bookingIds.add(bookingId)
    }
    return { bookingIds: [...bookingIds] }
  }

  private async lockOrdersOf(tx: TenantTx, payments: readonly { parts: { orderId: string }[] }[]): Promise<void> {
    const orderIds = payments.flatMap((payment) => payment.parts.map((part) => part.orderId))
    for (const orderId of [...new Set(orderIds)].sort())
      await tx.$queryRaw`SELECT id FROM sales_order WHERE id = ${orderId}::uuid FOR UPDATE`
  }

  private async timesOf(tx: TenantTx, parts: readonly RemainingPart[]): Promise<BookingTimes> {
    const times = await tx.booking.findMany({
      where: { id: { in: parts.flatMap((part) => (part.bookingId === null ? [] : [part.bookingId])) } },
      select: { id: true, startsAt: true, endsAt: true },
    })
    return new Map(times.map((row) => [row.id, row]))
  }

  /** The payment's own kind with opposite signs on these parts, so the order owes them again; answers the sum. */
  private postVoid(
    tx: TenantTx,
    payment: TestPayment,
    parts: readonly RemainingPart[],
    actor: LedgerActor,
    now: Date,
  ): Promise<number> {
    const undone = parts.map(({ orderId, orderDuePartId, bookingId, remainingMinor }) => ({
      orderId,
      orderDuePartId,
      bookingId,
      amountMinor: 0 - remainingMinor,
    }))
    return this.postUndone(tx, payment, undone, actor, now)
  }

  /** Under the credit's lock when a draw is what comes back: a spend beside it would otherwise lose on the version. */
  private async postUndone(
    tx: TenantTx,
    payment: TestPayment,
    undone: readonly UndonePart[],
    actor: LedgerActor,
    now: Date,
  ): Promise<number> {
    const amountMinor = 0 - undone.reduce((sum, part) => sum + part.amountMinor, 0)
    if (payment.tender === Tender.credit) await this.topUps.lockCredit(tx, drawerOf(payment))
    await this.ledger.post(tx, {
      kind: tenderPosting(payment.tender).kind,
      actor,
      occurredAt: now,
      entries: undoneEntries(payment, undone, amountMinor),
    })
    return amountMinor
  }

  /**
   * What `requestForPayment` would round, read only: each slice as `RefundWriter` rounds it, since a refund over two
   * bookings rounds twice. The e2e suite holds this against the rows that request really writes.
   */
  async previewForPayment(
    tx: TenantTx,
    req: { paymentId: string; amountMinor: number; target: RefundTarget },
  ): Promise<{ roundingMinor: number }> {
    const { slices } = walkParts(await this.refundableParts(tx, req), req.amountMinor)
    const { currency } = await tx.payment.findUniqueOrThrow({
      where: { id: req.paymentId },
      select: { currency: true },
    })
    const roundingOf = ({ tender, amountMinor }: RefundSlice): number => {
      const route = tenderRefund(tender)
      const toCredit = route.onlyToCredit || (req.target === RefundTarget.credit && !route.onlyBack)
      return !toCredit && route.rounds ? roundCash(amountMinor, currency).roundingMinor : 0
    }
    return { roundingMinor: slices.reduce((sum, slice) => sum + roundingOf(slice), 0) }
  }

  /** A payment's remaining parts; above what they hold is 409 `REFUND_TOO_LARGE [refundableMinor]`. */
  private async refundableParts(
    tx: TenantTx,
    req: { paymentId: string; amountMinor: number },
  ): Promise<RemainingPart[]> {
    const parts = await this.remainingOf(tx, { paymentId: req.paymentId })
    const refundableMinor = parts.reduce((sum, part) => sum + part.remainingMinor, 0)
    if (req.amountMinor > refundableMinor)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.REFUND_TOO_LARGE,
        'This is more than can still be refunded of this payment.',
        [String(refundableMinor)],
      )
    return parts
  }

  /**
   * Online money that found nothing left to settle goes back (§2.5, `payment_too_late`; §13.13 `surplus`): by the payment,
   * since no booking is left to walk, the way it came, with no write-down because no charge stands against it. `shares`
   * names where the money is surplus; with none, the walk takes the payment's newest parts. The caller locked the
   * payment's orders.
   */
  async requestSystemForPayment(
    tx: TenantTx,
    req: { paymentId: string; amountMinor: number; reason: RefundReason; shares?: readonly ShareCap[] },
    now: Date,
  ): Promise<void> {
    const parts = await this.remainingOf(tx, { paymentId: req.paymentId })
    const { slices } = walkParts(req.shares ? capToShares(parts, req.shares) : parts, req.amountMinor)
    const context: RefundContext = {
      target: RefundTarget.original_method,
      reason: req.reason,
      note: null,
      staffId: null,
      updatedBy: null,
      actor: { kind: ActorKind.system, staffId: null },
      now,
    }
    for (const slice of slices) {
      const destination = await this.destinationOf(tx, slice.orderId, context.target)
      if (destination === null) throw new Error('A payment was taken, so its centre has a company to refund from.')
      await this.writer.write(tx, slice, destination, context, null)
    }
  }

  /**
   * The gateway took the request (§2.7), or a person found that it did: the row says so, and its credit note comes last
   * in the transaction (§6). False when the row is no longer in `from`.
   */
  async acceptRefund(
    tx: TenantTx,
    refundId: string,
    from: readonly RefundStatus[],
    posting: RefundOutcomePosting,
  ): Promise<boolean> {
    const { count } = await tx.refund.updateMany({
      where: { id: refundId, status: { in: [...from] } },
      data: { status: RefundStatus.accepted, acceptedAt: posting.now, updatedBy: posting.updatedBy },
    })
    if (count === 0) return false
    await this.billing.issueCreditNote(tx, { id: refundId })
    return true
  }

  /**
   * The one way a refund fails (§2.7, ADR-E; credit design §8.1), refused, proven unsent, or found failed later: the row
   * becomes `failed`, so the money counts as refundable again, and its `refund` transaction posts back with opposite
   * signs, so the order reads overpaid. A write-down stays: a person re-issues the refund, and that one writes down
   * nothing more. A top-up's reversal is undone too. Test money on a centre gone live is the exception: there is nothing
   * to re-issue and nothing real to restore, so what the reversal put back is taken off again and the payment is stamped,
   * which leaves a court unpaid. The caller locked the order; false when the row is no longer in `from`.
   */
  async reverseRefund(
    tx: TenantTx,
    refundId: string,
    from: readonly RefundStatus[],
    posting: RefundOutcomePosting,
  ): Promise<boolean> {
    const { count } = await tx.refund.updateMany({
      where: { id: refundId, status: { in: [...from] }, reversalTransactionId: null },
      data: { status: RefundStatus.failed, updatedBy: posting.updatedBy },
    })
    if (count === 0) return false
    const refund = await tx.refund.findUniqueOrThrow({
      where: { id: refundId },
      select: {
        orderId: true,
        reason: true,
        payment: {
          select: {
            id: true,
            tender: true,
            giftVoucherId: true,
            testMode: true,
            customerProfile: { select: { id: true, mergedIntoId: true } },
          },
        },
        ledgerTransaction: {
          select: {
            entries: {
              select: {
                amountMinor: true,
                orderDuePartId: true,
                bookingId: true,
                account: {
                  select: {
                    kind: true,
                    orderId: true,
                    customerProfileId: true,
                    benefitProviderId: true,
                    passId: true,
                    giftVoucherId: true,
                  },
                },
              },
            },
          },
        },
      },
    })
    const { entries } = refund.ledgerTransaction
    const posted = await this.ledger.post(tx, {
      kind: LedgerTransactionKind.refund,
      actor: posting.actor,
      occurredAt: posting.now,
      entries: entries.map((entry): EntryDraft => ({
        account: accountRefOf(entry.account),
        amountMinor: 0 - Number(entry.amountMinor),
        ...(entry.orderDuePartId === null ? {} : { orderDuePartId: entry.orderDuePartId }),
        ...(entry.bookingId === null ? {} : { bookingId: entry.bookingId }),
      })),
    })
    if (posted === null) throw new Error('A refund posted an amount, so its reversal posts one.')
    await tx.refund.update({ where: { id: refundId }, data: { reversalTransactionId: posted.transactionId } })
    const wentLiveAt = refund.payment?.testMode ? await this.ledger.gatewayWentLive(tx) : null
    if (refund.payment && wentLiveAt !== null) {
      const undone = entries.flatMap((entry): UndonePart[] =>
        entry.account.kind === LedgerAccountKind.order && entry.orderDuePartId !== null
          ? [
              {
                orderId: refund.orderId,
                orderDuePartId: entry.orderDuePartId,
                bookingId: entry.bookingId,
                amountMinor: 0 - Number(entry.amountMinor),
              },
            ]
          : [],
      )
      await this.postUndone(tx, refund.payment, undone, posting.actor, posting.now)
      await tx.payment.updateMany({
        where: { id: refund.payment.id, testCreditVoidedAt: null },
        data: { testCreditVoidedAt: wentLiveAt },
      })
      return true
    }
    if (SYSTEM_REASONS.includes(refund.reason)) return true
    const destination = await this.destinationOf(tx, refund.orderId, RefundTarget.original_method)
    // An anonymised profile can hold no balance: the money stays on the order, overpaid, for a person to pay out.
    if (destination?.topUp && destination.creditProfileId !== null)
      for (const entry of entries)
        if (entry.orderDuePartId !== null)
          await this.topUps.restoreAfterFailedRefund(
            tx,
            {
              orderId: refund.orderId,
              duePartId: entry.orderDuePartId,
              profileId: destination.creditProfileId,
              amountMinor: Number(entry.amountMinor),
            },
            posting.actor,
            posting.now,
          )
    return true
  }

  /** The credit notes of what a booking's refunds handed back at once; last in the transaction (§6). */
  async issueDocuments(tx: TenantTx, e: { orderId: string; bookingId: string }): Promise<void> {
    await this.issueDocumentsOf(
      tx,
      await tx.refund.findMany({
        where: { ...e, status: RefundStatus.accepted, documents: { none: {} } },
        select: { id: true, status: true },
        orderBy: { id: 'asc' },
      }),
    )
  }

  /** A gateway refund gets its credit note when the gateway accepts it (`acceptRefund`), so only `accepted` rows do here. */
  async issueDocumentsOf(tx: TenantTx, refunds: readonly { id: string; status: RefundStatus }[]): Promise<void> {
    for (const refund of refunds)
      if (refund.status === RefundStatus.accepted) await this.billing.issueCreditNote(tx, refund)
  }

  /**
   * A refund never creates a debt on money that is over (§2.7): what the refund left outstanding on an ended booking or
   * a fee is written down, and never more, so a refund of a mere overpayment, like late money, writes nothing down. A
   * top-up order owes nothing to write down: its charge is undone instead, which takes the credit back (credit design §2.7).
   */
  private async writeDownForRefund(
    tx: TenantTx,
    order: { id: string; bookingId: string | null },
    shares: readonly { orderDuePartId: string; amountMinor: number }[],
    posting: { actor: LedgerActor; now: Date },
    destination: RefundDestination,
  ): Promise<void> {
    if (shares.length === 0) return
    if (destination.topUp) {
      const profileId = destination.creditProfileId
      if (profileId === null) throw new Error('A top-up of an anonymised profile is refused before this.')
      for (const share of shares)
        await this.topUps.reverse(
          tx,
          { orderId: order.id, duePartId: share.orderDuePartId, profileId, amountMinor: share.amountMinor },
          posting.actor,
          posting.now,
        )
      return
    }
    const rows = await this.ledger.outstandingRows(tx, { orderIds: [order.id] })
    const entries = shares.flatMap((share) => {
      const row = rows.find((r) => r.duePartId === share.orderDuePartId && r.bookingId === order.bookingId)
      return adjustmentEntries(
        order.id,
        { orderDuePartId: share.orderDuePartId, bookingId: order.bookingId },
        0 - Math.min(share.amountMinor, row?.outstandingMinor ?? 0),
      )
    })
    await this.ledger.post(tx, {
      kind: LedgerTransactionKind.order_adjustment,
      actor: posting.actor,
      occurredAt: posting.now,
      entries,
    })
  }

  /**
   * The vouchers this money would go back on, locked before it is read whether they can still spend, so a void waits or
   * has already landed: it never leaves money on a voucher it has just emptied. Credit first, the one lock order everywhere,
   * as voucher money goes back after the rest. Nothing to lock for money with no voucher in it.
   */
  private async lockVoucherMoney(
    tx: TenantTx,
    where: Pick<Prisma.PaymentPartWhereInput, 'orderId' | 'paymentId'>,
  ): Promise<void> {
    const parts = await tx.paymentPart.findMany({
      where: { ...where, payment: { giftVoucherId: { not: null } } },
      select: {
        order: { select: { customerProfile: { select: { id: true, mergedIntoId: true } } } },
        payment: { select: { giftVoucherId: true } },
      },
    })
    const voucherIds = [...new Set(parts.flatMap(({ payment }) => payment.giftVoucherId ?? []))].sort()
    const [first] = parts
    if (first === undefined) return
    const { id, mergedIntoId } = first.order.customerProfile
    await this.credit.lock(tx, mergedIntoId ?? id)
    for (const voucherId of voucherIds)
      await tx.$queryRaw`
        SELECT v.id FROM product_gift_voucher v
        WHERE v.centre_id = app_current_centre_id() AND v.id = ${voucherId}::uuid
        FOR NO KEY UPDATE`
  }

  /** The walk and where it goes; null when `canRefund` says no. */
  private async plan(
    tx: TenantTx,
    req: RefundAsk,
  ): Promise<{ walk: RefundWalk; destination: RefundDestination } | null> {
    const destination = await this.destinationOf(tx, req.orderId, req.target)
    if (destination === null) return null
    const walk = await this.walkOf(tx, req)
    if (walk.unbackedMinor > 0) return null
    if ((await this.realLeftOfTestCredit(tx, walk.slices)) !== null) return null
    const tenders = walk.slices.map((slice) => slice.tender)
    return this.serves(destination, tenders, req.target, req.initiator) ? { walk, destination } : null
  }

  /**
   * A test draw on credit that the switch left spent, once the centre is live (credit design §2.9, Credit plan's correction).
   * A draw made in test mode spent test money first, so what of a profile's such draws was real is what they still hold above
   * all the test money that came in, and that much may go back to credit: real money, and the sum falls as it goes. Null when
   * this refund is within it, else what is left, for the caller's refusal.
   */
  private async realLeftOfTestCredit(tx: TenantTx, slices: readonly RefundSlice[]): Promise<number | null> {
    const asked = new Map<string, number>()
    for (const { tender, paymentId, amountMinor } of slices)
      if (tender === Tender.credit && paymentId !== null)
        asked.set(paymentId, (asked.get(paymentId) ?? 0) + amountMinor)
    const draws = await tx.payment.findMany({
      where: { id: { in: [...asked.keys()] }, testMode: true },
      select: { id: true, customerProfile: { select: { id: true, mergedIntoId: true } } },
    })
    if (draws.length === 0 || (await this.ledger.gatewayWentLive(tx)) === null) return null
    const askedOf: TestDrawsSpent = new Map()
    for (const draw of draws) addSpent(askedOf, drawerOf(draw), asked.get(draw.id) ?? 0)
    for (const [profileId, askedMinor] of askedOf) {
      const realMinor = await this.realOfTestDraws(tx, profileId)
      if (askedMinor > realMinor) return realMinor
    }
    return null
  }

  private async realOfTestDraws(tx: TenantTx, profileId: string): Promise<number> {
    const draws = await tx.payment.findMany({
      where: {
        status: PaymentStatus.paid,
        tender: Tender.credit,
        testMode: true,
        testCreditVoidedAt: null,
        customerProfile: { OR: [{ id: profileId }, { mergedIntoId: profileId }] },
      },
      select: { id: true },
    })
    const stillSpent = sumOf(await this.remainingOf(tx, { paymentId: { in: draws.map((draw) => draw.id) } }))
    return Math.max(0, stillSpent - (await this.topUps.testMoneyIn(tx, profileId)))
  }

  /** A booking's money, or an order's with no booking: never another order's, since many have none (passes design §8.4). */
  private async walkOf(
    tx: TenantTx,
    req: Pick<RefundAsk, 'orderId' | 'bookingId' | 'amountMinor'>,
  ): Promise<RefundWalk> {
    const { orderId, bookingId, amountMinor } = req
    if (bookingId !== null) return this.split(tx, { bookingId, amountMinor })
    return walkParts(await this.remainingOf(tx, { orderId, bookingId: null }), amountMinor)
  }

  /** `canRefund`: and credit money needs a balance to go back to, which an anonymised profile cannot hold. */
  private serves(
    destination: RefundDestination,
    tenders: readonly RefundMoney[],
    target: RefundTarget,
    initiator: RefundInitiator,
  ): boolean {
    const onlyToCredit = tenders.some((tender) => tenderRefund(tender).onlyToCredit)
    return mayServe(tenders, target, initiator) && (!onlyToCredit || destination.creditProfileId !== null)
  }

  private async servableDestination(
    tx: TenantTx,
    orderId: string,
    slices: readonly RefundSlice[],
    target: RefundTarget,
  ): Promise<RefundDestination> {
    const destination = await this.destinationOf(tx, orderId, target)
    // A top-up's money goes back the way it came: to credit, it would be no refund at all (credit design §2.7).
    if (destination?.topUp && target === RefundTarget.credit)
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.REFUND_UNAVAILABLE,
        'A credit top-up cannot be refunded to credit.',
      )
    const tenders = slices.map((slice) => slice.tender)
    if (
      destination === null ||
      !this.serves(destination, tenders, target, 'staff') ||
      (destination.topUp && destination.creditProfileId === null)
    )
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.REFUND_UNAVAILABLE,
        'This payment cannot be refunded that way.',
      )
    return destination
  }

  /**
   * The order's money holder, as of now (Review Focus 5): a duplicate's order follows the merge, and one that did not
   * still lands on the survivor, never on a merged profile. A refund writes a document, so a centre with no company row
   * (it never took money through this system) has nothing to issue it from yet: null, and the caller refuses.
   */
  private async destinationOf(tx: TenantTx, orderId: string, target: RefundTarget): Promise<RefundDestination | null> {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        centreId: true,
        currency: true,
        customerProfile: {
          select: { id: true, anonymisedAt: true, mergedInto: { select: { id: true, anonymisedAt: true } } },
        },
        lines: { where: { kind: OrderLineKind.credit_top_up }, select: { id: true }, take: 1 },
      },
    })
    const company = await tx.centreCompany.findUnique({
      where: { centreId: order.centreId },
      select: { centreId: true },
    })
    if (company === null) return null
    const holder = order.customerProfile.mergedInto ?? order.customerProfile
    const creditProfileId = holder.anonymisedAt === null ? holder.id : null
    if (target === RefundTarget.credit && creditProfileId === null) return null
    return {
      centreId: order.centreId,
      currency: order.currency,
      customerProfileId: order.customerProfile.id,
      creditProfileId,
      topUp: order.lines.length > 0,
    }
  }

  /**
   * The `failed` refunds whose payment has nothing left to refund: other refunds, which have not failed, took all of it.
   * A failed refund with no payment is not one: nothing here can say what became of its money.
   */
  async failedWithNothingLeft(tx: TenantTx): Promise<string[]> {
    const failed = await tx.refund.findMany({
      where: { status: RefundStatus.failed, paymentId: { not: null } },
      select: { id: true, paymentId: true },
    })
    const paymentIds = [...new Set(failed.flatMap(({ paymentId }) => (paymentId === null ? [] : [paymentId])))]
    const left = new Set(
      (await this.remainingOf(tx, { paymentId: { in: paymentIds } })).map(({ paymentId }) => paymentId),
    )
    return failed.filter(({ paymentId }) => paymentId !== null && !left.has(paymentId)).map(({ id }) => id)
  }

  /**
   * What each paid payment still has per due part and booking: its parts less what its refunds that have not failed
   * took from them, as those refunds' own entries say. Newest payment first.
   */
  private async remainingOf(
    tx: TenantTx,
    where: Pick<Prisma.PaymentPartWhereInput, 'bookingId' | 'orderId' | 'paymentId'>,
  ): Promise<RemainingPart[]> {
    const parts = await tx.paymentPart.findMany({
      // A payment the switch to live voided (`voidTestPayments`) has nothing left to give back.
      where: { ...where, payment: { status: PaymentStatus.paid, testCreditVoidedAt: null } },
      select: {
        paymentId: true,
        orderId: true,
        orderDuePartId: true,
        bookingId: true,
        amountMinor: true,
        orderDuePart: { select: { purpose: true, seq: true } },
        booking: { select: { status: true } },
        payment: {
          select: { tender: true, paidAt: true, giftVoucher: { select: { validUntil: true, voidedAt: true } } },
        },
      },
      orderBy: [{ payment: { paidAt: 'desc' } }, { paymentId: 'desc' }, { id: 'desc' }],
    })
    const refunds = await tx.refund.findMany({
      where: {
        paymentId: { in: [...new Set(parts.map((part) => part.paymentId))] },
        status: { not: RefundStatus.failed },
      },
      select: REFUND_TAKES,
    })
    const taken = takenByRefunds(refunds)
    const today = await this.todayOf(tx, parts)
    return parts.flatMap((part): RemainingPart[] => {
      const key = refundKey(part.paymentId, part.orderDuePartId, part.bookingId)
      const already = Math.min(part.amountMinor, taken.get(key) ?? 0)
      taken.set(key, (taken.get(key) ?? 0) - already)
      if (part.amountMinor === already) return []
      return [
        {
          paymentId: part.paymentId,
          tender: moneyOf(part.payment, today),
          orderId: part.orderId,
          orderDuePartId: part.orderDuePartId,
          bookingId: part.bookingId,
          purpose: part.orderDuePart.purpose,
          importedDebt: part.orderDuePart.seq >= DEBT_SEQ_FROM,
          bookingStatus: part.booking?.status ?? null,
          remainingMinor: part.amountMinor - already,
        },
      ]
    })
  }

  /** The centre's local date, read only when a voucher's validity needs it. */
  private async todayOf(tx: TenantTx, parts: readonly { payment: { tender: Tender } }[]): Promise<LocalDate | null> {
    if (!parts.some((part) => part.payment.tender === Tender.voucher)) return null
    const { timezone } = await tx.centre.findFirstOrThrow({ select: { timezone: true } })
    return localPartsOf(new Date(), timezone).date
  }

  /**
   * What the booking still has of money settled in the old system (data-migration design §7.4): no `Payment` backs it, so
   * its `Refund` has `paymentId` null. Read from the entries, as what a refund took is, so a delta of the import counts.
   */
  private async importedOf(tx: TenantTx, bookingId: string): Promise<RemainingPart[]> {
    const entries = await tx.ledgerEntry.findMany({
      where: {
        bookingId,
        orderDuePartId: { not: null },
        transaction: { kind: LedgerTransactionKind.imported_settlement },
        account: { kind: LedgerAccountKind.order },
      },
      select: {
        orderDuePartId: true,
        amountMinor: true,
        account: { select: { orderId: true } },
        orderDuePart: { select: { purpose: true, seq: true } },
        booking: { select: { status: true } },
      },
    })
    if (entries.length === 0) return []
    const taken = takenByRefunds(
      await tx.refund.findMany({
        where: { bookingId, paymentId: null, status: { not: RefundStatus.failed } },
        select: REFUND_TAKES,
      }),
    )
    const parts = new Map<string, RemainingPart>()
    for (const { orderDuePartId, amountMinor, account, orderDuePart, booking } of entries) {
      if (orderDuePartId === null || orderDuePart === null || account.orderId === null) continue
      const part = parts.get(orderDuePartId) ?? {
        paymentId: null,
        tender: IMPORTED_MONEY,
        orderId: account.orderId,
        orderDuePartId,
        bookingId,
        purpose: orderDuePart.purpose,
        importedDebt: orderDuePart.seq >= DEBT_SEQ_FROM,
        bookingStatus: booking?.status ?? null,
        remainingMinor: 0 - (taken.get(refundKey(null, orderDuePartId, bookingId)) ?? 0),
      }
      part.remainingMinor -= Number(amountMinor)
      parts.set(orderDuePartId, part)
    }
    return [...parts.values()].filter((part) => part.remainingMinor > 0)
  }
}
