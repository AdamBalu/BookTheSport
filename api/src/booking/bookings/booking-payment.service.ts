import { Inject, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, BookingStatus, Payment, Prisma } from '../../../generated/prisma'
import { BenefitCardUsesService } from '../../benefit-cards/uses/benefit-card-uses.service'
import { localPartsOf } from '../../catalogue/availability/local-time'
import { CustomLogger } from '../../logging/logger.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CodeGate } from '../../products/codes/code-gate.service'
import { CreditService } from '../../sales/credit/credit.service'
import { CreditSpendService } from '../../sales/credit/credit-spend.service'
import { AllocatedPart } from '../../sales/payments/allocation'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { PayOrderDto } from './bookings.dto'
import { BookingsService, PaymentDraft } from './bookings.service'
import { CheckoutSnapshot, reservationOf, snapshotOf, TenderReservation, tenderShares } from './checkout-snapshot'
import { CheckoutTendersService, TenderContext, TendersToApply } from './checkout-tenders.service'
import { HoldExpiryService, holdLost } from './hold-expiry.service'
import { bookingConfirmedRow, confirmedEvent } from './order-confirmed'

export { PaymentChannelEnum, PayOrderDto } from './bookings.dto'
export { GATEWAY_MINIMUM_MINOR } from './checkout.service'
export type { TenderReservation } from './checkout-snapshot'

const MINUTE_MS = 60_000
/** A payment cancelled at the gateway leaves this long to retry or pick the desk (payments design §2.5). */
const AFTER_CANCEL_MS = 10 * MINUTE_MS
const SYSTEM = { kind: ActorKind.system, staffId: null }

/** A held order ready to be paid: the booking side of the start, for the `Payment` that `src/payments` writes. */
export interface PreparedPayment extends Omit<PaymentDraft, 'courts' | 'duePartId'> {
  amountMinor: number
  parts: AllocatedPart[]
  reservation: TenderReservation
}

/** What `PAID` did to a held order: nothing, or the confirmation with the money it drew beside the gateway's. */
export type PaidHeldOrder =
  | { outcome: 'too_late' }
  | {
      outcome: 'confirmed'
      /** The other `Payment`s it settled, for their receipts, which come last (§6). */
      payments: Payment[]
      bookingIds: string[]
    }

/** What `confirmPaid` reads of the gateway's `Payment`. */
interface PaidGatewayPayment {
  id: string
  updatedBy: string | null
  checkoutSnapshot: Prisma.JsonValue
  creditReservedMinor: number
  testMode: boolean
  parts: readonly { orderDuePartId: string }[]
}

/** The stored plan as `apply` reads it: exactly what was reserved and shown. */
const tendersOf = ({ pass, voucher }: CheckoutSnapshot, payment: { creditReservedMinor: number }): TendersToApply => ({
  pass:
    pass === null
      ? null
      : {
          passId: pass.passId,
          usesNeeded: pass.usesNeeded,
          courts: pass.courts.map(({ bookingId, uses, coveredMinor }) => ({ key: bookingId, uses, coveredMinor })),
        },
  voucher,
  remainderMinor: payment.creditReservedMinor,
})

/**
 * A held order and its payment, on the booking's side (payments design §2.5, plan P10): `src/payments` reaches booking
 * tables only through here. Every method runs in the caller's tenant transaction, never across a gateway call.
 */
@Injectable()
export class BookingPaymentService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly bookings: BookingsService,
    private readonly benefitCards: BenefitCardUsesService,
    private readonly credit: CreditService,
    private readonly creditSpend: CreditSpendService,
    private readonly tenders: CheckoutTendersService,
    private readonly codes: CodeGate,
    private readonly holds: HoldExpiryService,
    private readonly logger: CustomLogger,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
  ) {}

  /** Step 1 of a start; the caller writes the `Payment` from the answer, in this same transaction. */
  async prepare(orderId: string, body: PayOrderDto, now: Date, ip: string): Promise<PreparedPayment> {
    const { courts, duePartId, ...draft } = await this.bookings.draftForPayment(orderId, body, now, ip)
    const { gatewayMinor, gatewayParts } = tenderShares(
      { orderId, duePartId },
      courts,
      draft.creditDrawMinor,
      draft.snapshot.voucher?.amountMinor ?? 0,
    )
    return { ...draft, amountMinor: gatewayMinor, parts: gatewayParts, reservation: reservationOf(draft.snapshot) }
  }

  /**
   * `PAID` on a held order (§2.5), with the order locked. If every booking is still stored `held`, even past its time
   * (it still holds the constraint, nobody took the court), the order is confirmed at the price paid, with no re-quote
   * (PRC-7). Otherwise nothing is revived: `too_late`, and the caller sends the money back. So too when a court's time is
   * over: a live payment protects its hold for 8 days, and a booking in the past delivers nothing. A court still being
   * played stands: the customer paying a minute into it is there. So too when what it reserved
   * of credit, a pass or a voucher has somehow fallen short (a restore, a void, a mistaken direct write): nothing is
   * half-confirmed (credit design §2.4, passes design §4.1). So too when the draft has changed since this attempt was
   * started (a cancelled attempt, then another with other add-ons): the snapshot it paid for no longer exists, and a
   * refusal here would roll back and keep the money with no refund. The gateway payment is no longer live here, so its
   * reservations no longer count against themselves.
   */
  async confirmPaid(
    tx: TenantTx,
    payment: PaidGatewayPayment & { heldOrderId: string },
    now: Date,
  ): Promise<PaidHeldOrder> {
    const orderId = payment.heldOrderId
    const rows = await tx.booking.findMany({
      where: { orderId },
      select: {
        id: true,
        centreId: true,
        activityId: true,
        startsAt: true,
        endsAt: true,
        status: true,
        version: true,
        bookerProfileId: true,
      },
    })
    const [first] = rows
    if (!first || rows.some((row) => row.status !== BookingStatus.held || row.endsAt <= now)) {
      await this.shortenHold(tx, orderId, now)
      return { outcome: 'too_late' }
    }
    // The booker, not the payment's profile: a merge moved the booking and the money to the survivor (§8.4).
    const profileId = first.bookerProfileId
    if (payment.creditReservedMinor > 0) {
      await this.credit.lock(tx, profileId)
      if ((await this.credit.available(tx, profileId, now)) < payment.creditReservedMinor) {
        this.logger.errorWithCapture({
          message: 'The credit a paid payment reserved is no longer there. The gateway money goes back.',
          code: 'CREDIT_SHORT_AT_PAID',
          paymentId: payment.id,
        })
        await this.shortenHold(tx, orderId, now)
        return { outcome: 'too_late' }
      }
    }
    const snapshot = snapshotOf(payment.checkoutSnapshot)
    if (
      snapshot.courts.some((court) => !rows.some((row) => row.id === court.bookingId)) ||
      (await this.settlement.orderTotal(tx, orderId)) !== snapshot.totalMinor
    ) {
      this.logger.warn({
        message: 'The draft a paid payment was started on has changed since. The gateway money goes back.',
        code: 'DRAFT_CHANGED_AT_PAID',
        paymentId: payment.id,
      })
      await this.shortenHold(tx, orderId, now)
      return { outcome: 'too_late' }
    }
    const { centre } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { centre: { select: { timezone: true } } },
    })
    const tenders = tendersOf(snapshot, payment)
    const tenderContext: TenderContext = {
      profileId,
      activityId: first.activityId,
      date: localPartsOf(first.startsAt, centre.timezone).date,
      now,
      courts: snapshot.courts.map((court) => {
        const row = rows.find((candidate) => candidate.id === court.bookingId)
        if (!row) throw new Error(`Booking ${court.bookingId} of a payment's snapshot is not in its order.`)
        return {
          key: court.bookingId,
          minutes: (row.endsAt.getTime() - row.startsAt.getTime()) / MINUTE_MS,
          quote: court.quote,
          cardsMinor: court.coveredMinor,
        }
      }),
    }
    if (!(await this.tenders.stillAvailable(tx, tenders, tenderContext))) {
      this.logger.errorWithCapture({
        message: 'The pass or voucher a paid payment reserved is no longer there. The gateway money goes back.',
        code: 'TENDER_SHORT_AT_PAID',
        paymentId: payment.id,
      })
      await this.shortenHold(tx, orderId, now)
      return { outcome: 'too_late' }
    }
    if (snapshot.benefit !== null)
      await this.benefitCards.declare(tx, {
        order: { ...snapshot.benefit, courts: snapshot.courts },
        centreId: first.centreId,
        updatedBy: payment.updatedBy,
      })
    for (const row of rows) {
      const cards = snapshot.courts.find((court) => court.bookingId === row.id)?.cards ?? 0
      // The status the money says comes with `syncPaid`, after the posting; here the booking only stops being a hold.
      await tx.booking.update({
        where: { id: row.id, version: row.version, status: BookingStatus.held },
        data: {
          status: BookingStatus.confirmed_unpaid,
          payLater: cards > 0,
          holdExpiresAt: null,
          originalHoldExpiresAt: null,
          version: { increment: 1 },
          updatedBy: payment.updatedBy,
        },
        select: { id: true },
      })
      await tx.bookingEvent.create({
        data: {
          centreId: row.centreId,
          bookingId: row.id,
          ...confirmedEvent(snapshot.benefit?.providerId ?? null, cards),
          actorKind: ActorKind.system,
          actorAccountId: null,
        },
      })
    }
    const profile = await tx.customerProfile.findUniqueOrThrow({
      where: { id: first.bookerProfileId },
      select: { id: true, centreId: true, language: true },
    })
    await tx.notificationOutbox.createMany({
      data: [bookingConfirmedRow(profile, orderId, now)],
      skipDuplicates: true,
    })
    await this.settlement.bookingConfirmed(tx, { orderId, totalMinor: snapshot.totalMinor })
    // Named point (credit design §8.1, passes design §4.1): after `order_charge`, before the caller posts the gateway's
    // money. The pass's settlements, the voucher's `Payment`, then credit's, in that order; shortfalls were read above.
    if (snapshot.discountCodeId !== null)
      await this.codes.redeemPaid(tx, {
        centreId: first.centreId,
        discountCodeId: snapshot.discountCodeId,
        orderId,
        customerProfileId: profileId,
      })
    const voucherPayment = await this.tenders.apply(tx, tenders, {
      ...tenderContext,
      orderId,
      centreId: first.centreId,
      updatedBy: payment.updatedBy,
      paid: { actor: SYSTEM, testMode: payment.testMode },
    })
    const payments = [
      ...(voucherPayment === null ? [] : [voucherPayment]),
      ...(payment.creditReservedMinor > 0 ? [await this.spendReserved(tx, payment, profileId, now)] : []),
    ]
    return { outcome: 'confirmed', payments, bookingIds: rows.map((row) => row.id) }
  }

  /** The reservation becomes the credit `Payment`, in the walk the gateway's parts were written from (credit design §2.4). */
  private spendReserved(
    tx: TenantTx,
    payment: PaidGatewayPayment & { heldOrderId: string },
    profileId: string,
    now: Date,
  ): Promise<Payment> {
    const duePartId = payment.parts[0]?.orderDuePartId
    if (duePartId === undefined) throw new Error('A gateway payment of a held order has its parts.')
    const { courts, voucher } = snapshotOf(payment.checkoutSnapshot)
    const order = { orderId: payment.heldOrderId, duePartId }
    return this.creditSpend.spend(tx, {
      profileId,
      parts: tenderShares(order, courts, payment.creditReservedMinor, voucher?.amountMinor ?? 0).creditParts,
      amountMinor: payment.creditReservedMinor,
      actor: SYSTEM,
      updatedBy: payment.updatedBy,
      clientRequestId: null,
      testMode: payment.testMode,
      paidAt: now,
    })
  }

  /**
   * The payment that kept this hold can never confirm it: the order's held courts end now and their time is free. The
   * caller locked the order, so no writer moves a version under this; a court no longer held is left as it is.
   */
  async loseHold(tx: TenantTx, orderId: string, now: Date): Promise<void> {
    const held = await tx.booking.findMany({
      where: { orderId, status: BookingStatus.held },
      select: { id: true, version: true, bookerProfile: { select: { centre: { select: { timezone: true } } } } },
    })
    for (const { id, version, bookerProfile } of held)
      await this.holds.endHold(tx, id, version, holdLost(bookerProfile.centre.timezone), now)
  }

  /** Cancelled at the gateway: the hold keeps at most a short time, enough to retry or pick the desk (§2.5). */
  async shortenHold(tx: TenantTx, orderId: string, now: Date): Promise<void> {
    const latest = new Date(now.getTime() + AFTER_CANCEL_MS)
    await tx.booking.updateMany({
      where: { orderId, status: BookingStatus.held, holdExpiresAt: { gt: latest } },
      data: { holdExpiresAt: latest },
    })
  }
}
