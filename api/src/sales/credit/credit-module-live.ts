import { Injectable } from '@nestjs/common'

import { OrderLineKind, RefundTarget, Tender, TopUpRuleMode } from '../../../generated/prisma'
import { localPartsOf, toLocalDate } from '../../catalogue/availability/local-time'
import {
  countedItem,
  ModuleLiveItem,
  ModuleLiveKindEnum,
  ModuleLiveSource,
  stillCancellableWhere,
  TenantTx,
} from '../../platform/centres/module-live.port'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { protectingPaymentWhere } from '../orders/orders.service'
import { tenderRefund } from '../refunds/refund-split'
import { RefundsService } from '../refunds/refunds.service'

interface CancellableBooking {
  id: string
  startsAt: Date
}

/**
 * Kredit: accounts holding a balance, whatever can still refund to one, the top-up rule asking for credit before booking
 * (plan §1, a setting like the refund target), and a top-up still on the gateway's page, which `PaymentConfirmer`
 * delivers whatever the set says (§5). A booking keeps its policy version, and credit money goes back to
 * credit whatever a policy says, so the current policy alone can't answer.
 */
@Injectable()
export class CreditModuleLive implements ModuleLiveSource {
  readonly module = CentreModuleEnum.CREDIT

  constructor(private readonly refunds: RefundsService) {}

  async live(tx: TenantTx, now: Date): Promise<ModuleLiveItem[]> {
    const [row] = await tx.$queryRaw<{ accounts: number }[]>`
      SELECT COUNT(*)::int AS accounts FROM (
        SELECT a.id FROM ledger_account a
          JOIN ledger_entry e ON e.centre_id = a.centre_id AND e.account_id = a.id
        WHERE a.centre_id = app_current_centre_id() AND a.kind = 'customer_credit'
        GROUP BY a.id
        HAVING SUM(e.amount_minor) <> 0
      ) AS held`
    if (!row) throw new Error('A count always answers.')
    const topUps = await tx.payment.count({
      where: {
        ...protectingPaymentWhere(now),
        tender: Tender.gateway,
        parts: { some: { order: { lines: { some: { kind: OrderLineKind.credit_top_up } } } } },
      },
    })
    return [
      ...countedItem(ModuleLiveKindEnum.CREDIT_BALANCES, row.accounts),
      ...((await this.refundsToCredit(tx, now)) ? [{ kind: ModuleLiveKindEnum.REFUND_TO_CREDIT, count: null }] : []),
      ...((await this.topUpRuleOn(tx)) ? [{ kind: ModuleLiveKindEnum.TOP_UP_RULE, count: null }] : []),
      ...countedItem(ModuleLiveKindEnum.LIVE_PAYMENTS, topUps),
    ]
  }

  private async topUpRuleOn(tx: TenantTx): Promise<boolean> {
    const { topUpRuleMode } = await tx.centreSettings.findFirstOrThrow({ select: { topUpRuleMode: true } })
    return topUpRuleMode !== TopUpRuleMode.off
  }

  private async refundsToCredit(tx: TenantTx, now: Date): Promise<boolean> {
    const { refundTarget } = await tx.cancellationPolicy.findFirstOrThrow({
      where: { archivedAt: null },
      select: { refundTarget: true },
    })
    if (refundTarget === RefundTarget.credit) return true
    const cancellable = stillCancellableWhere(now)
    const onCreditVersion = await tx.booking.count({
      where: { ...cancellable, cancellationPolicy: { refundTarget: RefundTarget.credit } },
    })
    if (onCreditVersion > 0) return true
    const bookings = await tx.booking.findMany({
      where: cancellable,
      select: { id: true, origin: true, startsAt: true },
    })
    const parts = await this.refunds.remainingOnBookings(tx, bookings)
    if (parts.some(({ tender }) => tenderRefund(tender).onlyToCredit)) return true
    const voucherParts = parts.flatMap(({ tender, paymentId, bookingId }) =>
      tender === Tender.voucher && paymentId !== null ? [{ paymentId, bookingId }] : [],
    )
    return this.voucherEndsFirst(tx, voucherParts, bookings)
  }

  /** Voucher money good today, whose voucher is past its last day by the time its court starts: dead money by then. */
  private async voucherEndsFirst(
    tx: TenantTx,
    parts: readonly { paymentId: string; bookingId: string | null }[],
    bookings: readonly CancellableBooking[],
  ): Promise<boolean> {
    if (parts.length === 0) return false
    const payments = await tx.payment.findMany({
      where: { id: { in: parts.map(({ paymentId }) => paymentId) } },
      select: { id: true, giftVoucher: { select: { validUntil: true } } },
    })
    const { timezone } = await tx.centre.findFirstOrThrow({ select: { timezone: true } })
    const lastDayOf = new Map(payments.map(({ id, giftVoucher }) => [id, giftVoucher?.validUntil ?? null]))
    const startsOf = new Map(bookings.map(({ id, startsAt }) => [id, localPartsOf(startsAt, timezone).date]))
    return parts.some(({ paymentId, bookingId }) => {
      const lastDay = lastDayOf.get(paymentId) ?? null
      const starts = bookingId === null ? undefined : startsOf.get(bookingId)
      return lastDay !== null && starts !== undefined && toLocalDate(lastDay) < starts
    })
  }
}
