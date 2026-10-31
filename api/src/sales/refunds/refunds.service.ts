import { HttpStatus, Injectable } from '@nestjs/common'

import {
  ActorKind,
  BookingStatus,
  Currency,
  DuePartPurpose,
  LedgerTransactionKind,
  PaymentStatus,
  Prisma,
  Refund,
  RefundReason,
  RefundStatus,
  RefundTarget,
} from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { BillingService } from '../billing/billing.service'
import { roundCash } from '../ledger/cash-rounding'
import { LedgerService } from '../ledger/ledger.service'
import { adjustmentEntries, LedgerActor, refundEntries } from '../ledger/posting'
import { RefundRequest, RefundSplit, TenantTx } from '../settlement/settlement.port'
import {
  mayServe,
  RefundSlice,
  RefundWalk,
  RemainingPart,
  splitByTender,
  tenderRefund,
  walkParts,
} from './refund-split'

/** A booking still taking place: a refund on it reopens what is owed, rather than writing the charge down (§2.7). */
const ACTIVE: readonly BookingStatus[] = [
  BookingStatus.confirmed_unpaid,
  BookingStatus.confirmed_paid,
  BookingStatus.checked_in,
]

const refundKey = (paymentId: string | null, orderDuePartId: string | null, bookingId: string | null): string =>
  [paymentId ?? '', orderDuePartId ?? '', bookingId ?? ''].join('|')

/** Who the money goes to and in what currency: read once per order. */
interface RefundDestination {
  centreId: string
  currency: Currency
  customerProfileId: string
  /** The survivor of a merge; null for an anonymised profile, so a balance nobody could use is never made. */
  creditProfileId: string | null
}

/** What every `Refund` of one request says. */
interface RefundContext {
  target: RefundTarget
  reason: RefundReason
  note: string | null
  staffId: string | null
  updatedBy: string | null
  actor: LedgerActor
  now: Date
}

/** The manual route's request (payments design §2.7), on behalf of a staff member. */
export interface ManualRefundRequest extends RefundContext {
  paymentId: string
  amountMinor: number
  clientRequestId: string
}

type RefundAsk = Pick<RefundRequest, 'orderId' | 'bookingId' | 'amountMinor' | 'target' | 'initiator'>

/**
 * The refund's ledger side (PAY-3, XC-11, payments design §2.7): it walks the settled money newest first, writes one
 * `Refund` per payment, order and booking and posts each in the caller's transaction. Never a gateway call: a gateway
 * refund stays `pending` for the worker (T6). A credit note is issued separately, last in the transaction, because its
 * number's row stays locked until commit (§6).
 */
@Injectable()
export class RefundsService {
  constructor(
    private readonly ledger: LedgerService,
    private readonly billing: BillingService,
    private readonly audit: AuditService,
  ) {}

  /**
   * The walk over one booking's money. It never assumes every settled crown has a `Payment`: what has none is
   * `unbackedMinor`, refused until the migration's refund rule (I14) adds its step here. A benefit card's settlement is
   * the provider's money, so it lands there too and is never refunded.
   */
  async split(tx: TenantTx, req: { bookingId: string; amountMinor: number }): Promise<RefundWalk> {
    return walkParts(await this.remainingOf(tx, { bookingId: req.bookingId }), req.amountMinor)
  }

  async splitByTender(tx: TenantTx, req: { bookingId: string; amountMinor: number }): Promise<RefundSplit> {
    return splitByTender(req.amountMinor === 0 ? [] : (await this.split(tx, req)).slices)
  }

  /** Whether `request` would serve this now; read-only (`canRefund`, payments design §2.7). */
  async canRequest(tx: TenantTx, req: RefundAsk): Promise<boolean> {
    return req.amountMinor === 0 || (await this.plan(tx, req)) !== null
  }

  /** `SETTLEMENT.refund`: the amount goes back to the target, or nothing is written and the caller refuses. */
  async request(tx: TenantTx, req: RefundRequest, actor: LedgerActor): Promise<'done' | 'unsupported'> {
    if (req.amountMinor === 0) return 'done'
    const plan = await this.plan(tx, req)
    if (plan === null) return 'unsupported'
    const context = { ...req, actor, now: new Date() }
    for (const slice of plan.walk.slices) await this.write(tx, slice, plan.destination, context, null)
    return 'done'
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
    const parts = await this.remainingOf(tx, { paymentId: req.paymentId })
    const refundableMinor = parts.reduce((sum, part) => sum + part.remainingMinor, 0)
    if (req.amountMinor > refundableMinor)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.REFUND_TOO_LARGE,
        'This is more than can still be refunded of this payment.',
        [String(refundableMinor)],
      )
    const { slices } = walkParts(parts, req.amountMinor)
    const destinations = new Map<string, RefundDestination>()
    for (const orderId of new Set(slices.map((slice) => slice.orderId)))
      destinations.set(orderId, await this.servableDestination(tx, orderId, slices, req.target))
    const refunds: Refund[] = []
    const reopenedBookingIds = new Set<string>()
    for (const [index, slice] of slices.entries()) {
      const destination = destinations.get(slice.orderId)
      if (destination === undefined) throw new Error('Every slice has its destination.')
      // One request, several rows, one unique key: the first row holds the id, a replay reads them all by its prefix.
      const clientRequestId = index === 0 ? req.clientRequestId : `${req.clientRequestId}:${String(index)}`
      refunds.push(await this.write(tx, slice, destination, req, clientRequestId))
      const active = slice.bookingStatus !== null && ACTIVE.includes(slice.bookingStatus)
      await this.writeDownForRefund(
        tx,
        { id: slice.orderId, bookingId: slice.bookingId },
        slice.shares.filter((share) => !active || share.purpose === DuePartPurpose.fee),
        req,
      )
      if (active && slice.bookingId !== null) reopenedBookingIds.add(slice.bookingId)
    }
    return { refunds, reopenedBookingIds: [...reopenedBookingIds] }
  }

  /**
   * Online money that found nothing left to settle goes back (§2.5, `payment_too_late`; T5c's `surplus`): by the payment,
   * since no booking is left to walk, the way it came, with no write-down because no charge stands against it. The
   * caller locked the payment's orders.
   */
  async requestSystemForPayment(
    tx: TenantTx,
    req: { paymentId: string; amountMinor: number; reason: RefundReason },
    now: Date,
  ): Promise<void> {
    const { slices } = walkParts(await this.remainingOf(tx, { paymentId: req.paymentId }), req.amountMinor)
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
      await this.write(tx, slice, destination, context, null)
    }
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

  /** A gateway refund gets its credit note when the gateway accepts it (T6), so only `accepted` rows do here. */
  async issueDocumentsOf(tx: TenantTx, refunds: readonly { id: string; status: RefundStatus }[]): Promise<void> {
    for (const refund of refunds)
      if (refund.status === RefundStatus.accepted) await this.billing.issueCreditNote(tx, refund)
  }

  /**
   * A refund never creates a debt on money that is over (§2.7): what the refund left outstanding on an ended booking or
   * a fee is written down, and never more, so a refund of a mere overpayment, like late money, writes nothing down. One
   * function, because a top-up order takes another branch here (credit design §8.1).
   */
  private async writeDownForRefund(
    tx: TenantTx,
    order: { id: string; bookingId: string | null },
    shares: readonly { orderDuePartId: string; amountMinor: number }[],
    posting: { actor: LedgerActor; now: Date },
  ): Promise<void> {
    if (shares.length === 0) return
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

  /** The walk and where it goes; null when `canRefund` says no. */
  private async plan(
    tx: TenantTx,
    req: RefundAsk,
  ): Promise<{ walk: RefundWalk; destination: RefundDestination } | null> {
    const destination = await this.destinationOf(tx, req.orderId, req.target)
    if (destination === null) return null
    const walk = await this.split(tx, req)
    if (walk.unbackedMinor > 0) return null
    const tenders = walk.slices.map((slice) => slice.tender)
    return mayServe(tenders, req.target, req.initiator) ? { walk, destination } : null
  }

  private async servableDestination(
    tx: TenantTx,
    orderId: string,
    slices: readonly RefundSlice[],
    target: RefundTarget,
  ): Promise<RefundDestination> {
    const destination = await this.destinationOf(tx, orderId, target)
    const tenders = slices.map((slice) => slice.tender)
    if (destination === null || !mayServe(tenders, target, 'staff'))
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
    }
  }

  /** One `Refund` and its balanced transaction: cash rounded as the drawer hands it back (plan P13). */
  private async write(
    tx: TenantTx,
    slice: RefundSlice,
    destination: RefundDestination,
    context: RefundContext,
    clientRequestId: string | null,
  ): Promise<Refund> {
    const toCredit = context.target === RefundTarget.credit
    const route = tenderRefund(slice.tender)
    const tender = toCredit ? null : slice.tender
    const roundingMinor =
      !toCredit && route.rounds ? roundCash(slice.amountMinor, destination.currency).roundingMinor : 0
    const posted = await this.ledger.post(tx, {
      kind: LedgerTransactionKind.refund,
      actor: context.actor,
      occurredAt: context.now,
      entries: refundEntries(
        slice,
        tender === null ? { creditProfileId: destination.creditProfileId ?? '' } : { tender },
        roundingMinor,
      ),
    })
    if (posted === null) throw new Error('A refund posts an amount.')
    const status = toCredit ? RefundStatus.accepted : route.status
    const refund = await tx.refund.create({
      data: {
        centreId: destination.centreId,
        orderId: slice.orderId,
        paymentId: slice.paymentId,
        bookingId: slice.bookingId,
        ledgerTransactionId: posted.transactionId,
        staffId: context.staffId,
        actorKind: context.actor.kind,
        target: context.target,
        tender,
        status,
        reason: context.reason,
        note: context.note,
        amountMinor: slice.amountMinor,
        roundingMinor,
        acceptedAt: status === RefundStatus.accepted ? context.now : null,
        clientRequestId,
        updatedBy: context.updatedBy,
      },
    })
    // ADM-5 is staff actions: a customer's own cancellation or the system's refund has no staff actor (design §6).
    if (context.actor.kind === ActorKind.staff)
      await this.audit.record(tx, {
        entityType: 'Refund',
        entityId: refund.id,
        oldValues: null,
        newValues: {
          amountMinor: refund.amountMinor,
          roundingMinor,
          target: refund.target,
          tender: refund.tender,
          status,
          reason: refund.reason,
          hasNote: refund.note !== null,
          paymentId: refund.paymentId,
          orderId: refund.orderId,
          bookingId: refund.bookingId,
        },
        anchors: { customerProfileId: destination.customerProfileId },
      })
    return refund
  }

  /**
   * What each paid payment still has per due part and booking: its parts less what its refunds that have not failed
   * took from them, as those refunds' own entries say. Newest payment first.
   */
  private async remainingOf(
    tx: TenantTx,
    where: Pick<Prisma.PaymentPartWhereInput, 'bookingId' | 'paymentId'>,
  ): Promise<RemainingPart[]> {
    const parts = await tx.paymentPart.findMany({
      where: { ...where, payment: { status: PaymentStatus.paid } },
      select: {
        paymentId: true,
        orderId: true,
        orderDuePartId: true,
        bookingId: true,
        amountMinor: true,
        orderDuePart: { select: { purpose: true } },
        booking: { select: { status: true } },
        payment: { select: { tender: true, paidAt: true } },
      },
      orderBy: [{ payment: { paidAt: 'desc' } }, { paymentId: 'desc' }, { id: 'desc' }],
    })
    const refunds = await tx.refund.findMany({
      where: {
        paymentId: { in: [...new Set(parts.map((part) => part.paymentId))] },
        status: { not: RefundStatus.failed },
      },
      select: {
        paymentId: true,
        ledgerTransaction: {
          select: {
            entries: {
              where: { orderDuePartId: { not: null } },
              select: { orderDuePartId: true, bookingId: true, amountMinor: true },
            },
          },
        },
      },
    })
    const taken = new Map<string, number>()
    for (const { paymentId, ledgerTransaction } of refunds)
      for (const entry of ledgerTransaction.entries) {
        const key = refundKey(paymentId, entry.orderDuePartId, entry.bookingId)
        taken.set(key, (taken.get(key) ?? 0) + Number(entry.amountMinor))
      }
    return parts.flatMap((part): RemainingPart[] => {
      const key = refundKey(part.paymentId, part.orderDuePartId, part.bookingId)
      const already = Math.min(part.amountMinor, taken.get(key) ?? 0)
      taken.set(key, (taken.get(key) ?? 0) - already)
      if (part.amountMinor === already) return []
      return [
        {
          paymentId: part.paymentId,
          tender: part.payment.tender,
          orderId: part.orderId,
          orderDuePartId: part.orderDuePartId,
          bookingId: part.bookingId,
          purpose: part.orderDuePart.purpose,
          bookingStatus: part.booking?.status ?? null,
          remainingMinor: part.amountMinor - already,
        },
      ]
    })
  }
}
