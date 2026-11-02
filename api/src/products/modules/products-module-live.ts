import { Injectable } from '@nestjs/common'

import { LocalDate } from '../../catalogue/availability/local-time'
import {
  countedItem,
  ModuleLiveItem,
  ModuleLiveKindEnum,
  ModuleLiveSource,
  TenantTx,
} from '../../platform/centres/module-live.port'
import { CentreModuleEnum } from '../../tenancy/centre-modules'

/** Permanentky a členství: a pass with a use left, one not yet started included, and a membership not ended (§5). */
@Injectable()
export class PassesModuleLive implements ModuleLiveSource {
  readonly module = CentreModuleEnum.PASSES

  async live(tx: TenantTx, _now: Date, today: LocalDate): Promise<ModuleLiveItem[]> {
    const [row] = await tx.$queryRaw<{ passes: number; memberships: number }[]>`
      SELECT
        (SELECT COUNT(*)::int FROM product_pass p
          WHERE p.centre_id = app_current_centre_id() AND p.deleted_at IS NULL AND p.voided_at IS NULL
            AND (p.valid_until IS NULL OR p.valid_until >= ${today}::date)
            AND EXISTS (
              SELECT 1 FROM product_pass_allowance a
              WHERE a.centre_id = p.centre_id AND a.pass_id = p.id AND a.deleted_at IS NULL
                AND a.uses_granted + COALESCE((
                  SELECT SUM(u.delta) FROM product_pass_use u
                  WHERE u.centre_id = a.centre_id AND u.allowance_id = a.id AND u.deleted_at IS NULL
                ), 0) > 0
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
    ]
  }
}

/** Poukazy a slevové kódy: a voucher still holding value, as `held` in `CentreContextService.offersOf` (§5). */
@Injectable()
export class VouchersModuleLive implements ModuleLiveSource {
  readonly module = CentreModuleEnum.VOUCHERS

  async live(tx: TenantTx, _now: Date, today: LocalDate): Promise<ModuleLiveItem[]> {
    const [row] = await tx.$queryRaw<{ vouchers: number }[]>`
      SELECT COUNT(*)::int AS vouchers FROM (
        SELECT v.id FROM product_gift_voucher v
          JOIN ledger_account a ON a.centre_id = v.centre_id AND a.gift_voucher_id = v.id
          JOIN ledger_entry e ON e.centre_id = a.centre_id AND e.account_id = a.id
        WHERE v.centre_id = app_current_centre_id() AND v.deleted_at IS NULL AND v.voided_at IS NULL
          AND (v.valid_until IS NULL OR v.valid_until >= ${today}::date)
        GROUP BY v.id
        HAVING SUM(e.amount_minor) < 0
      ) AS held`
    if (!row) throw new Error('A count always answers.')
    return countedItem(ModuleLiveKindEnum.LIVE_VOUCHERS, row.vouchers)
  }
}
