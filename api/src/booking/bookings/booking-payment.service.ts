import { Inject, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, BookingStatus, Prisma } from '../../../generated/prisma'
import { BenefitCardUsesService } from '../../benefit-cards/uses/benefit-card-uses.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { AllocatedPart, allocateItems, splitAcrossTenders } from '../../sales/payments/allocation'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { PayOrderDto } from './bookings.dto'
import { BookingsService, PaymentDraft } from './bookings.service'
import { CheckoutCourt, snapshotOf } from './checkout-snapshot'
import { bookingConfirmedRow, confirmedEvent } from './order-confirmed'

export { PaymentChannelEnum, PayOrderDto } from './bookings.dto'
export { GATEWAY_MINIMUM_MINOR } from './checkout.service'

const MINUTE_MS = 60_000
/** A payment cancelled at the gateway leaves this long to retry or pick the desk (payments design §2.5). */
const AFTER_CANCEL_MS = 10 * MINUTE_MS

/** A held order ready to be paid: the booking side of the start, for the `Payment` that `src/payments` writes. */
export interface PreparedPayment extends Omit<PaymentDraft, 'courts' | 'duePartId'> {
  amountMinor: number
  parts: AllocatedPart[]
}

/**
 * The amount and the parts of a held order's payment (credit design §8.1): the courts in display order, what a draw from
 * credit takes first, the gateway the rest. So the draw at `PAID` and these parts agree.
 */
function gatewayShare(
  order: { orderId: string; duePartId: string },
  courts: readonly CheckoutCourt[],
  creditDrawMinor: number,
): { amountMinor: number; parts: AllocatedPart[] } {
  const shares = courts.map((court) => ({
    ...order,
    bookingId: court.bookingId,
    outstandingMinor: court.quote.totalMinor - court.coveredMinor,
  }))
  const remainderMinor = shares.reduce((sum, share) => sum + share.outstandingMinor, 0)
  const all = allocateItems([{ duePartId: order.duePartId, bookingId: null, amountMinor: remainderMinor }], shares)
  if (!all) throw new Error('The remainder is what the courts owe.')
  const amountMinor = remainderMinor - creditDrawMinor
  const [, parts = []] = splitAcrossTenders(all, [creditDrawMinor, amountMinor])
  return { amountMinor, parts }
}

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
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
  ) {}

  /** Step 1 of a start; the caller writes the `Payment` from the answer, in this same transaction. */
  async prepare(
    orderId: string,
    body: PayOrderDto,
    tenders: { creditDrawMinor: number },
    now: Date,
  ): Promise<PreparedPayment> {
    const { courts, duePartId, ...draft } = await this.bookings.draftForPayment(orderId, body, now)
    return { ...draft, ...gatewayShare({ orderId, duePartId }, courts, tenders.creditDrawMinor) }
  }

  /**
   * `PAID` on a held order (§2.5), with the order locked. If every booking is still stored `held`, even past its time
   * (it still holds the constraint, nobody took the court), the order is confirmed at the price paid, with no re-quote
   * (PRC-7). Otherwise nothing is revived: `too_late`, and the caller sends the money back.
   */
  async confirmPaid(
    tx: TenantTx,
    payment: { heldOrderId: string; updatedBy: string | null; checkoutSnapshot: Prisma.JsonValue },
    now: Date,
  ): Promise<'confirmed' | 'too_late'> {
    const orderId = payment.heldOrderId
    const rows = await tx.booking.findMany({
      where: { orderId },
      select: { id: true, centreId: true, status: true, version: true, bookerProfileId: true },
    })
    const [first] = rows
    if (!first || rows.some((row) => row.status !== BookingStatus.held)) {
      await this.shortenHold(tx, orderId, now)
      return 'too_late'
    }
    const snapshot = snapshotOf(payment.checkoutSnapshot)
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
    // Named point (credit design §8.1, passes design §7): after `order_charge`, before the caller posts the gateway's
    // money. Pass settlements, the voucher's and credit's `Payment` go here, in that order; a shortfall answers `too_late`.
    return 'confirmed'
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
