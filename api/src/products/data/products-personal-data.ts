import { LedgerAccountKind } from '../../../generated/prisma'
import { fromLocalDate, todayIn, toLocalDate } from '../../catalogue/availability/local-time'
import { PersonalDataInput, PersonalDataStep, StepBlocker, TenantTx } from '../../customer-data/personal-data.port'

/** `ErasureBlockerEnum.PASS`: a step imports only the port, so the value is spelled here, as the booking step's. */
const PASS_BLOCKER = 'pass'

const dateOrNull = (date: Date | null): string | null => (date === null ? null : toLocalDate(date))
const nameOf = (held: { orderLine: { label: string | null } | null; product: { name: string } }): string =>
  held.orderLine?.label ?? held.product.name
const NAMED = { orderLine: { select: { label: true } }, product: { select: { name: true } } } as const

/**
 * The products step of an erasure (passes design §9): a voucher loses its purchaser and stays valid, because someone else
 * may hold it; failed code attempts go. Passes, memberships and redemptions stay on the anonymised profile.
 *
 * It injects nothing (depcruise `personal-data-steps-inject-nothing`): `personal-data-steps.module.ts` instantiates it.
 */
export class ProductsPersonalData implements PersonalDataStep {
  readonly name = 'products'

  /**
   * §9.2: a usable pass whose account holds value, with `count` the value in minor units, as credit. The ledger is read
   * directly: a step injects nothing. A free-hours pass holds no value, and an expired or voided one can't be used.
   */
  async blockers(tx: TenantTx, input: PersonalDataInput): Promise<StepBlocker[]> {
    const today = fromLocalDate(todayIn(input.timezone, input.now))
    const { _sum } = await tx.ledgerEntry.aggregate({
      where: {
        account: {
          kind: LedgerAccountKind.pass,
          pass: {
            holderProfileId: { in: [...input.profileIds] },
            voidedAt: null,
            OR: [{ validUntil: null }, { validUntil: { gte: today } }],
          },
        },
      },
      _sum: { amountMinor: true },
    })
    // Credit-normal: what the centre still owes is negative in the entries.
    const passMinor = -Number(_sum.amountMinor ?? 0)
    return passMinor > 0 ? [{ blocker: PASS_BLOCKER, count: passMinor }] : []
  }

  /** §9.2: the copy. A voucher's code is in no column and its hash isn't read; no staff id, no replay key, no address. */
  async export(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, unknown[]>> {
    const profileIds = { in: [...input.profileIds] }
    const passes = await tx.pass.findMany({
      where: { holderProfileId: profileIds },
      select: {
        ...NAMED,
        id: true,
        holderProfileId: true,
        membershipId: true,
        validFrom: true,
        validUntil: true,
        voidedAt: true,
        createdAt: true,
        allowances: {
          select: {
            id: true,
            usesGranted: true,
            minutesPerUse: true,
            valuePerUseMinor: true,
            activity: { select: { name: true } },
            uses: {
              select: { kind: true, delta: true, reason: true, bookingId: true, createdAt: true },
              orderBy: { id: 'asc' },
            },
          },
          orderBy: { id: 'asc' },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
    const memberships = await tx.membership.findMany({
      where: { customerProfileId: profileIds },
      select: {
        ...NAMED,
        id: true,
        customerProfileId: true,
        startsOn: true,
        endsOn: true,
        horizonDays: true,
        freeMinutesPerPeriod: true,
        voidedAt: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
    const vouchers = await tx.giftVoucher.findMany({
      where: { purchaserProfileId: profileIds },
      select: { ...NAMED, id: true, codeLast4: true, faceValueMinor: true, validUntil: true, createdAt: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
    const remaining = await this.voucherRemainders(
      tx,
      vouchers.map((voucher) => voucher.id),
    )
    const redemptions = await tx.discountCodeRedemption.findMany({
      where: { customerProfileId: profileIds },
      select: {
        customerProfileId: true,
        orderId: true,
        createdAt: true,
        discountCode: { select: { code: true } },
      },
      orderBy: { id: 'asc' },
    })
    return {
      passes: passes.map((pass) => ({
        id: pass.id,
        name: nameOf(pass),
        holderProfileId: pass.holderProfileId,
        membershipId: pass.membershipId,
        validFrom: toLocalDate(pass.validFrom),
        validUntil: dateOrNull(pass.validUntil),
        voidedAt: pass.voidedAt,
        createdAt: pass.createdAt,
        allowances: pass.allowances.map(({ activity, ...allowance }) => ({
          ...allowance,
          activityName: activity.name,
        })),
      })),
      memberships: memberships.map((membership) => ({
        id: membership.id,
        name: nameOf(membership),
        customerProfileId: membership.customerProfileId,
        startsOn: toLocalDate(membership.startsOn),
        endsOn: toLocalDate(membership.endsOn),
        horizonDays: membership.horizonDays,
        freeMinutesPerPeriod: membership.freeMinutesPerPeriod,
        voidedAt: membership.voidedAt,
        createdAt: membership.createdAt,
      })),
      vouchers: vouchers.map((voucher) => ({
        id: voucher.id,
        name: nameOf(voucher),
        last4: voucher.codeLast4,
        faceValueMinor: voucher.faceValueMinor,
        remainingMinor: remaining.get(voucher.id) ?? 0,
        validUntil: dateOrNull(voucher.validUntil),
        createdAt: voucher.createdAt,
      })),
      discountCodesUsed: redemptions.map(({ discountCode, ...redemption }) => ({
        ...redemption,
        code: discountCode.code,
      })),
    }
  }

  async erase(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, number>> {
    const profileIds = { in: [...input.profileIds] }
    const vouchers = await tx.giftVoucher.updateMany({
      where: { purchaserProfileId: profileIds },
      data: { purchaserProfileId: null },
    })
    const codeAttempts = await tx.codeAttempt.deleteMany({ where: { customerProfileId: profileIds } })
    return { vouchers: vouchers.count, codeAttempts: codeAttempts.count }
  }

  /** What each voucher still holds, positive, as `voucherBalances` reads it; a step can't reach the ledger's service. */
  private async voucherRemainders(tx: TenantTx, voucherIds: string[]): Promise<Map<string, number>> {
    const accounts = await tx.ledgerAccount.findMany({
      where: { kind: LedgerAccountKind.gift_voucher, giftVoucherId: { in: voucherIds } },
      select: { giftVoucherId: true, entries: { select: { amountMinor: true } } },
    })
    return new Map(
      accounts.map(({ giftVoucherId, entries }) => [
        giftVoucherId ?? '',
        0 - entries.reduce((sum, entry) => sum + Number(entry.amountMinor), 0),
      ]),
    )
  }
}
