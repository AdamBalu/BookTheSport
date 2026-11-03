import { HttpStatus, Injectable } from '@nestjs/common'

import {
  DuePartPurpose,
  LedgerAccountKind,
  LedgerTransactionKind,
  OrderLineKind,
  PaymentStatus,
  Prisma,
  Refund,
  RefundReason,
  RefundStatus,
  RefundTarget,
  Tender,
} from '../../../generated/prisma'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { roundCash } from '../ledger/cash-rounding'
import { LedgerService } from '../ledger/ledger.service'
import {
  creditPayoutEntries,
  creditTopUpEntries,
  currentCentre,
  LedgerActor,
  paymentEntries,
  testRefundVoidEntries,
} from '../ledger/posting'
import { RefundWriter } from '../refunds/refund-writer.service'
import type { TenantTx } from '../settlement/settlement.port'
import { CreditService } from './credit.service'

/** A top-up's order: what its `Payment` settles, and what `charge` posts against. */
interface TopUpOrder {
  orderId: string
  duePartId: string
}

/** A paid top-up in test money nothing has voided yet (credit design §2.9). */
const UNVOIDED_TEST_TOP_UP = {
  status: PaymentStatus.paid,
  testMode: true,
  testCreditVoidedAt: null,
  parts: { some: { order: { lines: { some: { kind: OrderLineKind.credit_top_up } } } } },
} satisfies Prisma.PaymentWhereInput

const TEST_TOP_UP_SELECT = {
  id: true,
  tender: true,
  customerProfile: { select: { id: true, mergedIntoId: true } },
  parts: { select: { orderId: true, orderDuePartId: true } },
} satisfies Prisma.PaymentSelect

type TestTopUp = Prisma.PaymentGetPayload<{ select: typeof TEST_TOP_UP_SELECT }>

/**
 * A refund of test money that became credit, which nothing has voided yet (credit design §2.9). Gateway money, or a draw on
 * a voucher the switch voided (it stamped that draw first): an expired voucher's money goes to credit. A draw on credit
 * going back is the customer's own credit returning, and what of it was test money is its top-up's to void.
 */
const UNVOIDED_TEST_REFUND = {
  target: RefundTarget.credit,
  status: RefundStatus.accepted,
  reversalTransactionId: null,
  testCreditVoidedAt: null,
  payment: {
    OR: [
      { testMode: true, tender: Tender.gateway },
      { tender: Tender.voucher, testCreditVoidedAt: { not: null } },
    ],
  },
} satisfies Prisma.RefundWhereInput

const TEST_REFUND_SELECT = {
  id: true,
  orderId: true,
  amountMinor: true,
  ledgerTransaction: {
    select: {
      entries: {
        where: { account: { kind: LedgerAccountKind.customer_credit } },
        select: {
          account: { select: { customerProfile: { select: { id: true, mergedIntoId: true } } } },
        },
        take: 1,
      },
    },
  },
} satisfies Prisma.RefundSelect

type TestRefund = Prisma.RefundGetPayload<{ select: typeof TEST_REFUND_SELECT }>

const holderOf = (refund: TestRefund): string => {
  const holder = refund.ledgerTransaction.entries[0]?.account.customerProfile
  if (!holder) throw new Error('A refund to credit has its entry on a customer credit account.')
  return holder.mergedIntoId ?? holder.id
}

const survivorOf = ({ id, mergedIntoId }: { id: string; mergedIntoId: string | null }): string => mergedIntoId ?? id

/**
 * What of each profile's test-mode draws stays spent after the switch has taken back what it takes back, by the profile
 * that holds the money now. A draw made in test mode spends test money first, so this much of the test money in is gone
 * already, and only the rest is on the balance to void (credit design §2.9, as corrected in the Credit plan).
 */
export type TestDrawsSpent = Map<string, number>

export const addSpent = (spent: TestDrawsSpent, profileId: string, amountMinor: number): void => {
  spent.set(profileId, (spent.get(profileId) ?? 0) + amountMinor)
}

/**
 * A top-up is an order with no booking (credit design §2.1, §2.3): one `credit_top_up` line at VAT 0, so no booking total
 * or price reader sees it, and one charge part due now. An abandoned attempt leaves an order that owes nothing.
 */
@Injectable()
export class CreditTopUpsService {
  constructor(
    private readonly credit: CreditService,
    private readonly ledger: LedgerService,
    private readonly refunds: RefundWriter,
  ) {}

  async create(
    tx: TenantTx,
    input: {
      profileId: string
      amountMinor: number
      createdByStaffId: string | null
      updatedBy: string | null
      now: Date
    },
  ): Promise<TopUpOrder> {
    return this.orderOf(tx, OrderLineKind.credit_top_up, input)
  }

  /**
   * A failed gateway refund gives the credit back (credit design §2.7, Review Focus 3): the `refund` reversal alone would
   * leave the customer with neither the money nor the credit. Adding needs no balance, only the lock.
   */
  async restoreAfterFailedRefund(
    tx: TenantTx,
    topUp: TopUpOrder & { profileId: string; amountMinor: number },
    actor: LedgerActor,
    occurredAt: Date,
  ): Promise<void> {
    await this.credit.lock(tx, topUp.profileId)
    await this.ledger.post(tx, {
      kind: LedgerTransactionKind.credit_top_up,
      actor,
      occurredAt,
      entries: creditTopUpEntries(topUp.orderId, topUp.duePartId, topUp.profileId, topUp.amountMinor),
    })
  }

  /**
   * `credit_top_up`: Dr the order, Cr the customer's credit, before the money posts, so that an allocation finds it owed
   * (Review Focus 2). A profile merged in the meantime has its money land on the survivor (§2.3). The lock only spares a
   * concurrent spend the version conflict; a top-up takes nothing down.
   */
  async charge(
    tx: TenantTx,
    topUp: TopUpOrder & { profileId: string; amountMinor: number },
    actor: LedgerActor,
    occurredAt: Date,
  ): Promise<void> {
    const { mergedIntoId } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: topUp.profileId },
      select: { mergedIntoId: true },
    })
    const profileId = mergedIntoId ?? topUp.profileId
    await this.credit.lock(tx, profileId)
    await this.ledger.post(tx, {
      kind: LedgerTransactionKind.credit_top_up,
      actor,
      occurredAt,
      entries: creditTopUpEntries(topUp.orderId, topUp.duePartId, profileId, topUp.amountMinor),
    })
  }

  /**
   * Undoes `amountMinor` of a top-up whose money is going back (credit design §2.7): `credit_top_up` with opposite signs,
   * so the order nets 0 beside the `refund`. Spent or reserved money cannot go back: 409 `CREDIT_INSUFFICIENT`. The caller
   * locked the order.
   */
  async reverse(
    tx: TenantTx,
    topUp: TopUpOrder & { profileId: string; amountMinor: number },
    actor: LedgerActor,
    occurredAt: Date,
  ): Promise<void> {
    await this.credit.lockAtLeast(tx, topUp.profileId, topUp.amountMinor, occurredAt)
    await this.ledger.post(tx, {
      kind: LedgerTransactionKind.credit_top_up,
      actor,
      occurredAt,
      entries: creditTopUpEntries(topUp.orderId, topUp.duePartId, topUp.profileId, 0 - topUp.amountMinor),
    })
  }

  /**
   * Hands back all that is available (credit design §2.7, worked example F): a new order with one `credit_payout` line,
   * `credit_payout` and `refund` on it, so it nets 0. What a live payment reserves stays. A stale `expectedMinor` is 409
   * `CREDIT_CHANGED [availableMinor]`. A sum that rounds to nothing in cash is refused: a drawer can't hand it over, and the
   * balance must not go for nothing; the terminal can pay it. The caller issues the credit note, last in the transaction (§6).
   */
  async payout(
    tx: TenantTx,
    input: {
      profileId: string
      expectedMinor: number
      tender: Extract<Tender, 'cash' | 'card_terminal'>
      staffId: string
      updatedBy: string
      clientRequestId: string
      actor: LedgerActor
      now: Date
    },
  ): Promise<Refund> {
    const { profileId, expectedMinor: amountMinor, staffId, updatedBy, actor, now } = input
    await this.credit.lock(tx, profileId)
    await this.assertNoTestMoney(tx, profileId)
    const availableMinor = await this.credit.available(tx, profileId, now)
    if (availableMinor !== amountMinor)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CREDIT_CHANGED, 'The credit available has changed.', [
        String(availableMinor),
      ])
    const { id: centreId, currency } = await currentCentre(tx)
    if (input.tender === Tender.cash && roundCash(amountMinor, currency).amountMinor === 0)
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.PAYMENT_AMOUNT_MISMATCH,
        'This sum rounds to nothing in cash.',
      )
    const { orderId, duePartId } = await this.orderOf(tx, OrderLineKind.credit_payout, {
      profileId,
      amountMinor,
      createdByStaffId: staffId,
      updatedBy,
      now,
    })
    await this.ledger.post(tx, {
      kind: LedgerTransactionKind.credit_payout,
      actor,
      occurredAt: now,
      entries: creditPayoutEntries(orderId, duePartId, profileId, amountMinor),
    })
    return this.refunds.write(
      tx,
      {
        orderId,
        paymentId: null,
        bookingId: null,
        tender: input.tender,
        amountMinor,
        shares: [{ orderDuePartId: duePartId, purpose: DuePartPurpose.charge, importedDebt: false, amountMinor }],
      },
      { centreId, currency, customerProfileId: profileId, creditProfileId: null },
      {
        target: RefundTarget.original_method,
        reason: RefundReason.credit_payout,
        note: null,
        staffId,
        updatedBy,
        actor,
        now,
      },
      input.clientRequestId,
    )
  }

  /**
   * Going live (credit design §2.9, worked example H): test money must not pay for a real court or leave the drawer as real
   * cash. Per profile, what goes is `max(0, test money in − test-mode draws that stay spent)`, capped by the balance, so a
   * draw made in test mode has spent test money first and the real money beside it stays. Newest first: refunds of test
   * money that became credit, then top-ups. Order locks first, all of them, then each account. In the caller's transaction,
   * the one that switches the mode, and after it: what a switch sees is stamped, so it is never voided twice. Answers what
   * it took.
   */
  async voidTestMoney(
    tx: TenantTx,
    actor: LedgerActor,
    now: Date,
    spent: ReadonlyMap<string, number>,
  ): Promise<{ voidedMinor: number; voidedCount: number }> {
    const topUps = await tx.payment.findMany({
      where: UNVOIDED_TEST_TOP_UP,
      select: TEST_TOP_UP_SELECT,
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
    })
    const refunds = await tx.refund.findMany({
      where: UNVOIDED_TEST_REFUND,
      select: TEST_REFUND_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    })
    const orderIds = [
      ...topUps.flatMap((topUp) => topUp.parts.map((part) => part.orderId)),
      ...refunds.map((r) => r.orderId),
    ]
    for (const orderId of [...new Set(orderIds)].sort())
      await tx.$queryRaw`SELECT id FROM sales_order WHERE id = ${orderId}::uuid FOR UPDATE`
    const charged = new Map<string, number>()
    for (const topUp of topUps) charged.set(topUp.id, await this.chargedOf(tx, topUp))
    const toVoid: TestDrawsSpent = new Map()
    for (const refund of refunds) addSpent(toVoid, holderOf(refund), refund.amountMinor)
    for (const topUp of topUps) addSpent(toVoid, survivorOf(topUp.customerProfile), charged.get(topUp.id) ?? 0)
    for (const [profileId, spentMinor] of spent) addSpent(toVoid, profileId, 0 - spentMinor)
    const limitOf = (profileId: string, amountMinor: number): number =>
      Math.max(0, Math.min(amountMinor, toVoid.get(profileId) ?? 0))
    let voidedMinor = 0
    for (const refund of refunds) {
      const profileId = holderOf(refund)
      const voided = await this.voidTestRefund(tx, refund, limitOf(profileId, refund.amountMinor), actor, now)
      addSpent(toVoid, profileId, 0 - voided)
      voidedMinor += voided
    }
    for (const topUp of topUps) {
      const profileId = survivorOf(topUp.customerProfile)
      const voided = await this.voidTopUp(tx, topUp, limitOf(profileId, charged.get(topUp.id) ?? 0), actor, now)
      addSpent(toVoid, profileId, 0 - voided)
      voidedMinor += voided
    }
    return { voidedMinor, voidedCount: topUps.length + refunds.length }
  }

  /**
   * A profile's test money that came in before the centre went live, whatever became of it: what its test-mode draws spent
   * first. Read after the switch, so the top-ups count by what they were charged, not by what is left of them.
   */
  async testMoneyIn(tx: TenantTx, profileId: string): Promise<number> {
    const customerProfile = { OR: [{ id: profileId }, { mergedIntoId: profileId }] }
    const wentLiveAt = await this.ledger.gatewayWentLive(tx)
    const topUps = await tx.payment.findMany({
      where: {
        customerProfile,
        status: PaymentStatus.paid,
        testMode: true,
        parts: UNVOIDED_TEST_TOP_UP.parts,
        ...(wentLiveAt === null ? {} : { paidAt: { lte: wentLiveAt } }),
      },
      select: {
        amountMinor: true,
        refunds: { where: { status: { not: RefundStatus.failed } }, select: { amountMinor: true } },
      },
    })
    const refunds = await tx.refund.aggregate({
      where: {
        target: RefundTarget.credit,
        status: RefundStatus.accepted,
        reversalTransactionId: null,
        payment: { ...UNVOIDED_TEST_REFUND.payment, customerProfile },
      },
      _sum: { amountMinor: true },
    })
    const fromTopUps = topUps.reduce(
      (sum, topUp) => sum + topUp.amountMinor - topUp.refunds.reduce((taken, refund) => taken + refund.amountMinor, 0),
      0,
    )
    return fromTopUps + (refunds._sum.amountMinor ?? 0)
  }

  /** The one lock on a profile's credit, for what puts credit back beside it (`RefundsService`'s voids). */
  lockCredit(tx: TenantTx, profileId: string): Promise<void> {
    return this.credit.lock(tx, profileId)
  }

  /** What a refund of test money left on the account (§2.9): what it may take, and what is there. On a merge's survivor. */
  private async voidTestRefund(
    tx: TenantTx,
    refund: TestRefund,
    limitMinor: number,
    actor: LedgerActor,
    now: Date,
  ): Promise<number> {
    const profileId = holderOf(refund)
    await this.credit.lock(tx, profileId)
    const amountMinor = Math.min(await this.credit.availableAtSwitch(tx, profileId, now), limitMinor)
    if (amountMinor > 0)
      await this.ledger.post(tx, {
        kind: LedgerTransactionKind.refund,
        actor,
        occurredAt: now,
        entries: testRefundVoidEntries(profileId, amountMinor),
      })
    await tx.refund.update({ where: { id: refund.id }, data: { testCreditVoidedAt: now } })
    return amountMinor
  }

  /**
   * A payout hands real cash over the desk, so credit with test money in it can't be paid out (credit design §2.9). Only
   * before the switch: going live voids it all. Credit is one sum, so any of it refuses all of it.
   */
  private async assertNoTestMoney(tx: TenantTx, profileId: string): Promise<void> {
    const customerProfile = { OR: [{ id: profileId }, { mergedIntoId: profileId }] }
    const topUps = await tx.payment.count({ where: { ...UNVOIDED_TEST_TOP_UP, customerProfile } })
    const refunds = await tx.refund.count({
      where: { ...UNVOIDED_TEST_REFUND, payment: { ...UNVOIDED_TEST_REFUND.payment, customerProfile } },
    })
    if (topUps + refunds + (await this.deadTestVoucherRefunds(tx, customerProfile)) > 0)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CREDIT_TEST_MONEY,
        'This credit holds test money, which cannot be paid out.',
      )
  }

  /**
   * Refunds to credit of a draw on a voucher test money bought, which went to credit because the voucher had died. The switch
   * stamps such draws and voids these, so until then nothing else marks them. Only before the switch: after it, what the walk
   * left is real money.
   */
  private async deadTestVoucherRefunds(
    tx: TenantTx,
    customerProfile: Prisma.CustomerProfileWhereInput,
  ): Promise<number> {
    if ((await this.ledger.gatewayWentLive(tx)) !== null) return 0
    return tx.refund.count({
      where: {
        target: RefundTarget.credit,
        status: RefundStatus.accepted,
        reversalTransactionId: null,
        testCreditVoidedAt: null,
        payment: {
          customerProfile,
          tender: Tender.voucher,
          giftVoucher: {
            orderLine: {
              order: { paymentParts: { some: { payment: { status: PaymentStatus.paid, testMode: true } } } },
            },
          },
        },
      },
    })
  }

  /**
   * Test money that arrives after the switch was in no walk: a payment keeps the mode it started in (payments design §3).
   * It is voided as it lands, so the account going live cannot leave a hole. The caller read that it went live, holding
   * the account's lock until commit, so a switch running now sees this payment as paid or was seen as live; it also
   * locked the order and posted the money.
   */
  async voidTestTopUp(tx: TenantTx, paymentId: string, actor: LedgerActor, now: Date): Promise<void> {
    const topUp = await tx.payment.findFirst({
      where: { id: paymentId, ...UNVOIDED_TEST_TOP_UP },
      select: TEST_TOP_UP_SELECT,
    })
    if (topUp !== null) await this.voidTopUp(tx, topUp, await this.chargedOf(tx, topUp), actor, now)
  }

  /**
   * `credit_top_up` and `payment` with opposite signs on the order's part, so it still nets 0, then the stamp that takes it
   * out of the walk. What it may take, and what is there. On the survivor, where a merge moved the money.
   */
  private async voidTopUp(
    tx: TenantTx,
    topUp: TestTopUp,
    limitMinor: number,
    actor: LedgerActor,
    now: Date,
  ): Promise<number> {
    const [part] = topUp.parts
    if (part === undefined) throw new Error('A paid top-up has its part.')
    const profileId = survivorOf(topUp.customerProfile)
    await this.credit.lock(tx, profileId)
    const amountMinor = Math.min(await this.credit.availableAtSwitch(tx, profileId, now), limitMinor)
    if (amountMinor > 0) {
      const { orderId, orderDuePartId } = part
      await this.ledger.post(tx, {
        kind: LedgerTransactionKind.credit_top_up,
        actor,
        occurredAt: now,
        entries: creditTopUpEntries(orderId, orderDuePartId, profileId, 0 - amountMinor),
      })
      await this.ledger.post(tx, {
        kind: LedgerTransactionKind.payment,
        actor,
        occurredAt: now,
        entries: paymentEntries({ tender: topUp.tender, amountMinor: 0 - amountMinor, roundingMinor: 0 }, [
          { orderId, orderDuePartId, bookingId: null, amountMinor: 0 - amountMinor },
        ]),
      })
    }
    await tx.payment.update({ where: { id: topUp.id }, data: { testCreditVoidedAt: now } })
    return amountMinor
  }

  /** The charge's net, not the payment's sum: a refund has already taken its share back. */
  private async chargedOf(tx: TenantTx, topUp: TestTopUp): Promise<number> {
    const [part] = topUp.parts
    if (part === undefined) throw new Error('A paid top-up has its part.')
    const charged = await tx.ledgerEntry.aggregate({
      where: {
        orderDuePartId: part.orderDuePartId,
        account: { kind: LedgerAccountKind.order },
        transaction: { kind: LedgerTransactionKind.credit_top_up },
      },
      _sum: { amountMinor: true },
    })
    return Number(charged._sum.amountMinor ?? 0)
  }

  /** An order with no booking: one line at VAT 0, so no booking total or price reader sees it, and one part due now. */
  private async orderOf(
    tx: TenantTx,
    kind: Extract<OrderLineKind, 'credit_top_up' | 'credit_payout'>,
    input: {
      profileId: string
      amountMinor: number
      createdByStaffId: string | null
      updatedBy: string | null
      now: Date
    },
  ): Promise<TopUpOrder> {
    const { id: centreId, currency } = await currentCentre(tx)
    const { amountMinor, updatedBy } = input
    const order = await tx.order.create({
      data: {
        centreId,
        customerProfileId: input.profileId,
        createdByStaffId: input.createdByStaffId,
        currency,
        updatedBy,
        dueParts: { create: [{ seq: 1, purpose: DuePartPurpose.charge, amountMinor, dueAt: input.now, updatedBy }] },
        lines: {
          create: [
            {
              kind,
              quantity: 1,
              unitPriceMinor: amountMinor,
              amountMinor,
              vatRateBp: 0,
              updatedBy,
            },
          ],
        },
      },
      select: { id: true, dueParts: { select: { id: true } } },
    })
    const [part] = order.dueParts
    if (part === undefined) throw new Error('This order is born with its due part.')
    return { orderId: order.id, duePartId: part.id }
  }
}
