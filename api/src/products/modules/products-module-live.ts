import { Injectable } from '@nestjs/common'

import { ProductKind, Tender } from '../../../generated/prisma'
import { LocalDate } from '../../catalogue/availability/local-time'
import {
  countedItem,
  ModuleLiveItem,
  ModuleLiveKindEnum,
  ModuleLiveSource,
  stillCancellableWhere,
  TenantTx,
} from '../../platform/centres/module-live.port'
import { protectingPaymentWhere } from '../../sales/orders/orders.service'
import { RefundsService } from '../../sales/refunds/refunds.service'
import { CentreModuleEnum } from '../../tenancy/centre-modules'

/** A sale still on the gateway's page: `PaymentConfirmer` delivers what it sells whatever the set says. */
const unfinishedSales = (tx: TenantTx, now: Date, kinds: ProductKind[]): Promise<number> =>
  tx.payment.count({
    where: {
      ...protectingPaymentWhere(now),
      tender: Tender.gateway,
      parts: { some: { order: { lines: { some: { product: { kind: { in: kinds } } } } } } },
    },
  })

/** The passes whose uses stand on a booking that can still be cancelled: `returnUnlessDead` would give them back. */
const passesBehindBookings = async (tx: TenantTx, now: Date): Promise<string[]> => {
  const uses = await tx.passUse.findMany({
    where: { booking: stillCancellableWhere(now) },
    select: { delta: true, bookingId: true, allowance: { select: { passId: true } } },
  })
  const standing = new Map<string, { passId: string; uses: number }>()
  for (const { delta, bookingId, allowance } of uses) {
    const key = `${bookingId ?? ''}|${allowance.passId}`
    const row = standing.get(key) ?? { passId: allowance.passId, uses: 0 }
    standing.set(key, { ...row, uses: row.uses - delta })
  }
  return [...standing.values()].flatMap((row) => (row.uses > 0 ? [row.passId] : []))
}

/**
 * Permanentky a členství: a pass with a use left, or one standing on a booking that can still be cancelled, one not yet
 * started included; a membership not ended; a sale of either still on the gateway's page (§5).
 */
@Injectable()
export class PassesModuleLive implements ModuleLiveSource {
  readonly module = CentreModuleEnum.PASSES

  async live(tx: TenantTx, now: Date, today: LocalDate): Promise<ModuleLiveItem[]> {
    const behindBookings = await passesBehindBookings(tx, now)
    const [row] = await tx.$queryRaw<{ passes: number; memberships: number }[]>`
      SELECT
        (SELECT COUNT(*)::int FROM product_pass p
          WHERE p.centre_id = app_current_centre_id() AND p.deleted_at IS NULL AND p.voided_at IS NULL
            AND (p.valid_until IS NULL OR p.valid_until >= ${today}::date)
            AND (
              p.id = ANY(${behindBookings}::uuid[])
              OR EXISTS (
                SELECT 1 FROM product_pass_allowance a
                WHERE a.centre_id = p.centre_id AND a.pass_id = p.id AND a.deleted_at IS NULL
                  AND a.uses_granted + COALESCE((
                    SELECT SUM(u.delta) FROM product_pass_use u
                    WHERE u.centre_id = a.centre_id AND u.allowance_id = a.id AND u.deleted_at IS NULL
                  ), 0) > 0
              )
            )
        ) AS passes,
        (SELECT COUNT(*)::int FROM product_membership m
          WHERE m.centre_id = app_current_centre_id() AND m.deleted_at IS NULL AND m.voided_at IS NULL
            AND m.ends_on >= ${today}::date
        ) AS memberships`
    if (!row) throw new Error('A row of counts always answers.')
    return [
      ...countedItem(ModuleLiveKindEnum.LIVE_PASSES, row.passes),
      ...countedItem(ModuleLiveKindEnum.LIVE_MEMBERSHIPS, row.memberships),
      ...countedItem(
        ModuleLiveKindEnum.LIVE_PAYMENTS,
        await unfinishedSales(tx, now, [ProductKind.pass, ProductKind.membership]),
      ),
    ]
  }
}

/**
 * Poukazy a slevové kódy: a voucher still holding value, as `held` in `CentreContextService.offersOf`, or with money on a
 * booking that can still be cancelled, which goes back onto it (`onlyBack`); a sale of one still on the gateway's page (§5).
 */
@Injectable()
export class VouchersModuleLive implements ModuleLiveSource {
  readonly module = CentreModuleEnum.VOUCHERS

  constructor(private readonly refunds: RefundsService) {}

  async live(tx: TenantTx, now: Date, today: LocalDate): Promise<ModuleLiveItem[]> {
    const behindBookings = await this.vouchersBehindBookings(tx, now)
    const [row] = await tx.$queryRaw<{ vouchers: number }[]>`
      SELECT COUNT(*)::int AS vouchers FROM (
        SELECT v.id FROM product_gift_voucher v
          JOIN ledger_account a ON a.centre_id = v.centre_id AND a.gift_voucher_id = v.id
          JOIN ledger_entry e ON e.centre_id = a.centre_id AND e.account_id = a.id
        WHERE v.centre_id = app_current_centre_id() AND v.deleted_at IS NULL AND v.voided_at IS NULL
          AND (v.valid_until IS NULL OR v.valid_until >= ${today}::date)
        GROUP BY v.id
        HAVING SUM(e.amount_minor) < 0 OR v.id = ANY(${behindBookings}::uuid[])
      ) AS held`
    if (!row) throw new Error('A count always answers.')
    return [
      ...countedItem(ModuleLiveKindEnum.LIVE_VOUCHERS, row.vouchers),
      ...countedItem(ModuleLiveKindEnum.LIVE_PAYMENTS, await unfinishedSales(tx, now, [ProductKind.gift_voucher])),
    ]
  }

  private async vouchersBehindBookings(tx: TenantTx, now: Date): Promise<string[]> {
    const bookings = await tx.booking.findMany({
      where: stillCancellableWhere(now),
      select: { id: true, origin: true },
    })
    const parts = await this.refunds.remainingOnBookings(tx, bookings)
    const paymentIds = parts.flatMap(({ tender, paymentId }) =>
      tender === Tender.voucher && paymentId !== null ? [paymentId] : [],
    )
    if (paymentIds.length === 0) return []
    const payments = await tx.payment.findMany({
      where: { id: { in: paymentIds } },
      select: { giftVoucherId: true },
    })
    return payments.flatMap(({ giftVoucherId }) => (giftVoucherId === null ? [] : [giftVoucherId]))
  }
}
