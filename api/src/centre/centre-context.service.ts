import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { todayIn } from '../catalogue/availability/local-time'
import { RACKET_PRESETS } from '../catalogue/presets/sport-presets'
import { IMAGE_DOCUMENT_SELECT } from '../documents/image.mapper'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { CentreContextStore, ResolvedCentre } from '../tenancy/centre-context.store'
import { CentreContextDto, CentreOffersDto } from './centre-context.dto'
import { CentreContextMapper } from './centre-context.mapper'

@Injectable()
export class CentreContextService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly store: CentreContextStore,
    private readonly mapper: CentreContextMapper,
  ) {}

  /** Runs inside the request's tenant transaction: `centre_site` is visible only for the resolved centre (RLS). */
  async get(): Promise<CentreContextDto> {
    const centre = this.store.get()
    if (!centre) throw new Error('The centre context needs a resolved centre (CentreScope required).')
    return this.getResolved(centre)
  }

  async getScript(): Promise<string> {
    const centre = this.store.get()
    return this.mapper.mapCentreContextToScript(centre ? await this.getResolved(centre) : null)
  }

  private async getResolved({ id }: ResolvedCentre): Promise<CentreContextDto> {
    const centre = await this.txHost.tx.centre.findUniqueOrThrow({
      where: { id },
      include: { site: { include: { logoDocument: { select: IMAGE_DOCUMENT_SELECT } } } },
    })
    return this.mapper.mapCentreContextToDto(centre, await this.offersOf(centre.timezone))
  }

  /** One statement on every page load. A voucher's balance is what its account's entries owe it, so a negative sum. */
  private async offersOf(timezone: string): Promise<CentreOffersDto> {
    const today = todayIn(timezone)
    const [row] = await this.txHost.tx.$queryRaw<(Omit<CentreOffersDto, 'voucherCodes'> & { held: boolean })[]>`
      WITH live AS (
        SELECT p.kind FROM product p
        WHERE p.centre_id = app_current_centre_id() AND p.deleted_at IS NULL AND p.status = 'active'
          AND (p.sold_online OR p.sold_at_desk)
          AND (p.valid_until_date IS NULL OR p.valid_until_date >= ${today}::date)
      )
      SELECT
        EXISTS (SELECT 1 FROM live WHERE kind = 'pass') AS passes,
        EXISTS (SELECT 1 FROM live WHERE kind = 'membership') AS memberships,
        EXISTS (SELECT 1 FROM live WHERE kind = 'gift_voucher') AS vouchers,
        EXISTS (
          SELECT 1 FROM product_gift_voucher v
            JOIN ledger_account a ON a.centre_id = v.centre_id AND a.gift_voucher_id = v.id
            JOIN ledger_entry e ON e.centre_id = a.centre_id AND e.account_id = a.id
          WHERE v.centre_id = app_current_centre_id() AND v.deleted_at IS NULL AND v.voided_at IS NULL
            AND (v.valid_until IS NULL OR v.valid_until >= ${today}::date)
          GROUP BY v.id
          HAVING SUM(e.amount_minor) < 0
        ) AS held,
        EXISTS (
          SELECT 1 FROM product_discount_code d
          WHERE d.centre_id = app_current_centre_id() AND d.deleted_at IS NULL AND d.archived_at IS NULL
            AND (d.valid_to IS NULL OR d.valid_to >= ${today}::date)
            AND (d.max_uses IS NULL OR d.max_uses > (
              SELECT COUNT(*) FROM product_discount_code_redemption r
              WHERE r.centre_id = d.centre_id AND r.discount_code_id = d.id AND r.deleted_at IS NULL
            ))
        ) AS "discountCodes",
        EXISTS (
          SELECT 1 FROM catalogue_activity a
          WHERE a.centre_id = app_current_centre_id() AND a.deleted_at IS NULL AND a.archived_at IS NULL AND a.bookable
            AND (a.custom_racket OR a.sport_preset::text = ANY (${RACKET_PRESETS}::text[]))
            AND EXISTS (
              SELECT 1 FROM catalogue_resource_activity l
                JOIN catalogue_resource r ON r.centre_id = l.centre_id AND r.id = l.resource_id
              WHERE l.centre_id = a.centre_id AND l.activity_id = a.id AND r.deleted_at IS NULL AND r.archived_at IS NULL
            )
        ) AS "racketSport"`
    if (!row) throw new Error('A row of EXISTS always answers.')
    const { passes, memberships, vouchers, held, discountCodes, racketSport } = row
    return { passes, memberships, vouchers, voucherCodes: vouchers || held, discountCodes, racketSport }
  }
}
