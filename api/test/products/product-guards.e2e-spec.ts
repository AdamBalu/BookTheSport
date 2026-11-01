import { INestApplication } from '@nestjs/common'

import { LedgerAccountKind, Prisma } from '../../generated/prisma'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createCardTestApp } from '../customer-desk/card-fixtures'
import { readPgSmokeRun } from '../pg-db'
import { asApp, inCentre, OwnerTx } from '../utils/centre.utils'
import { JIH } from '../utils/my-bookings.utils'

const PERMISSION_DENIED = /permission denied/
const CUSTOMER = PEOPLE_IDS.jihCustomer
const CZK = { centreId: JIH, currency: 'CZK' as const }
const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

/**
 * Passes design §6.2 and plan V0, as the runtime role unless a test says otherwise: what the database itself refuses, so
 * a bug in a service cannot overdraw a pass, spend a voucher twice or rewrite a voucher's code.
 */
describe('Product guards', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let activityId: string
  let groupId: string
  let productId: string
  let voucherProductId: string
  let counter = 0

  const asJihApp = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => asApp(db, JIH, fn)
  const owner = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)

  const asPlatform = <T>(restoring: boolean, fn: (tx: OwnerTx) => Promise<T>): Promise<T> =>
    db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE bts_platform`
      if (restoring) await tx.$executeRaw`SELECT set_config('app.platform_restore', 'on', true)`
      return fn(tx)
    })

  const newPass = async (usesGranted: number): Promise<{ passId: string; allowanceId: string }> =>
    owner(async (tx) => {
      const pass = await tx.pass.create({
        data: { centreId: JIH, productId, holderProfileId: CUSTOMER, validFrom: new Date('2026-10-31') },
        select: { id: true },
      })
      const allowance = await tx.passAllowance.create({
        data: { centreId: JIH, passId: pass.id, activityId, usesGranted, minutesPerUse: 60, valuePerUseMinor: 22_500 },
        select: { id: true },
      })
      return { passId: pass.id, allowanceId: allowance.id }
    })

  const newVoucher = (codeHash: string | null = null): Promise<{ id: string }> =>
    owner((tx) =>
      tx.giftVoucher.create({
        data: { ...CZK, productId: voucherProductId, faceValueMinor: 100_000, codeHash },
        select: { id: true },
      }),
    )

  const useOf = (allowanceId: string, delta: number): Prisma.PassUseUncheckedCreateInput => ({
    centreId: JIH,
    allowanceId,
    delta,
    kind: 'booking',
    actorKind: 'customer',
  })

  /** Refused by the check PostgreSQL runs at commit, and a real commit keeps nothing (PGlite swallows a failed COMMIT). */
  const expectRefusedAtCommit = async (
    write: (tx: OwnerTx) => Promise<void>,
    guard: RegExp,
    count: (tx: OwnerTx) => Promise<number>,
  ): Promise<void> => {
    const before = await owner(count)
    let written = false
    const atTheCheck = asJihApp(async (tx) => {
      await write(tx)
      written = true
      await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`
    })
    await expect(atTheCheck).rejects.toThrow(guard)
    expect(written).toBe(true)

    const committed = asJihApp(write)
    if (readPgSmokeRun()) await expect(committed).rejects.toThrow(guard)
    else await committed
    expect(await owner(count)).toBe(before)
  }

  /** The system account of a kind, created as the first posting would. */
  const systemAccount = async (tx: OwnerTx, kind: LedgerAccountKind): Promise<string> => {
    const found = await tx.ledgerAccount.findFirst({ where: { kind }, select: { id: true } })
    return (found ?? (await tx.ledgerAccount.create({ data: { ...CZK, kind }, select: { id: true } }))).id
  }

  const post = async (tx: OwnerTx, accountId: string, debitMinor: number): Promise<void> => {
    const { id } = await tx.ledgerTransaction.create({
      data: { ...CZK, kind: 'order_adjustment', actorKind: 'system', occurredAt: new Date() },
    })
    await tx.ledgerEntry.createMany({
      data: [
        { centreId: JIH, transactionId: id, accountId, amountMinor: debitMinor },
        { centreId: JIH, transactionId: id, accountId: await systemAccount(tx, 'revenue'), amountMinor: -debitMinor },
      ],
    })
  }

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    await owner(async (tx) => {
      activityId = (await tx.activity.findFirstOrThrow({ select: { id: true } })).id
      groupId = (await tx.customerGroup.findFirstOrThrow({ select: { id: true } })).id
      const base = { centreId: JIH, name: 'Mix 8', updatedBy: 'seed' }
      productId = (await tx.product.create({ data: { ...base, kind: 'pass', priceMinor: 180_000, vatRateBp: 2100 } }))
        .id
      voucherProductId = (
        await tx.product.create({
          data: { ...base, kind: 'gift_voucher', priceMinor: 100_000, vatRateBp: 0, voucherValueMinor: 100_000 },
        })
      ).id
    })
  })

  afterAll(async () => {
    await app.close()
  })

  describe('ledger_account_owner', () => {
    it('refuses a pass account without its pass, and a voucher account naming an order', async () => {
      const { id: orderId } = await owner((tx) =>
        tx.order.create({ data: { ...CZK, customerProfileId: CUSTOMER }, select: { id: true } }),
      )
      const { passId } = await newPass(1)
      const { id: giftVoucherId } = await newVoucher()
      const refused = [
        { kind: 'pass' as const },
        { kind: 'pass' as const, giftVoucherId },
        { kind: 'pass' as const, passId, customerProfileId: CUSTOMER },
        { kind: 'gift_voucher' as const },
        { kind: 'gift_voucher' as const, orderId },
        { kind: 'gift_voucher' as const, giftVoucherId, orderId },
        { kind: 'gift_voucher' as const, passId },
        { kind: 'cash' as const, passId },
        { kind: 'customer_credit' as const, customerProfileId: CUSTOMER, giftVoucherId },
        { kind: 'order' as const, orderId, passId },
      ]
      for (const data of refused) {
        await expect(asJihApp((tx) => tx.ledgerAccount.create({ data: { ...CZK, ...data } }))).rejects.toThrow(
          /ledger_account_owner/,
        )
      }
    })

    it('takes one account per pass and per voucher, and no second', async () => {
      const { passId } = await newPass(1)
      const { id: giftVoucherId } = await newVoucher()
      const owners = [
        { kind: 'pass' as const, passId },
        { kind: 'gift_voucher' as const, giftVoucherId },
      ]
      for (const data of owners) {
        await asJihApp((tx) => tx.ledgerAccount.create({ data: { ...CZK, ...data } }))
        await expect(asJihApp((tx) => tx.ledgerAccount.create({ data: { ...CZK, ...data } }))).rejects.toThrow(
          /Unique constraint|ledger_account_one/,
        )
      }
    })
  })

  describe('ledger_credit_not_negative', () => {
    it.each(['pass', 'gift_voucher'] as const)(
      'refuses a %s account past zero at commit, and takes exactly zero',
      async (kind) => {
        const data =
          kind === 'pass'
            ? { kind, passId: (await newPass(1)).passId }
            : { kind, giftVoucherId: (await newVoucher()).id }
        const account = await owner((tx) =>
          tx.ledgerAccount.create({ data: { ...CZK, ...data }, select: { id: true } }),
        )
        const entries = (tx: OwnerTx) => tx.ledgerEntry.count({ where: { accountId: account.id } })
        await owner((tx) => post(tx, account.id, -10_000))

        await expectRefusedAtCommit(
          (tx) => post(tx, account.id, 10_001),
          new RegExp(`ledger_credit_not_negative: ${kind} account`),
          entries,
        )

        await asJihApp((tx) => post(tx, account.id, 10_000))
        expect(await owner(entries)).toBe(2)
      },
    )
  })

  describe('product_pass_use', () => {
    it('refuses an UPDATE and a DELETE as the runtime role', async () => {
      const { allowanceId } = await newPass(5)
      const use = await owner((tx) => tx.passUse.create({ data: useOf(allowanceId, -1), select: { id: true } }))
      await expect(asJihApp((tx) => tx.passUse.update({ where: { id: use.id }, data: { delta: -2 } }))).rejects.toThrow(
        PERMISSION_DENIED,
      )
      await expect(asJihApp((tx) => tx.passUse.delete({ where: { id: use.id } }))).rejects.toThrow(PERMISSION_DENIED)
    })

    it('refuses a delta of 0, and a reason on anything but an adjustment', async () => {
      const { allowanceId } = await newPass(5)
      await expect(asJihApp((tx) => tx.passUse.create({ data: useOf(allowanceId, 0) }))).rejects.toThrow(
        /product_pass_use_delta/,
      )
      await expect(
        asJihApp((tx) => tx.passUse.create({ data: { ...useOf(allowanceId, -1), reason: 'goodwill' } })),
      ).rejects.toThrow(/product_pass_use_reason/)
      await asJihApp((tx) =>
        tx.passUse.create({ data: { ...useOf(allowanceId, -1), kind: 'adjustment', reason: 'goodwill' } }),
      )
    })

    it('refuses an overdraw at commit, and takes the last use', async () => {
      const { allowanceId } = await newPass(2)
      const uses = (tx: OwnerTx) => tx.passUse.count({ where: { allowanceId } })
      await expectRefusedAtCommit(
        async (tx) => {
          await tx.passUse.create({ data: useOf(allowanceId, -3) })
        },
        /product_pass_allowance_not_overdrawn/,
        uses,
      )

      await asJihApp((tx) => tx.passUse.create({ data: useOf(allowanceId, -2) }))
      expect(await owner(uses)).toBe(1)
      await expectRefusedAtCommit(
        async (tx) => {
          await tx.passUse.create({ data: useOf(allowanceId, -1) })
        },
        /product_pass_allowance_not_overdrawn/,
        uses,
      )
    })

    it('sums a use and a return of one transaction, whatever their order', async () => {
      const { allowanceId } = await newPass(1)
      await asJihApp(async (tx) => {
        await tx.passUse.create({ data: useOf(allowanceId, -1) })
        await tx.passUse.create({ data: { ...useOf(allowanceId, 1), kind: 'return' } })
        await tx.passUse.create({ data: useOf(allowanceId, -1) })
      })
      expect(await owner((tx) => tx.passUse.count({ where: { allowanceId } }))).toBe(3)
    })

    it('lets only a restore write an overdrawn allowance', async () => {
      const { allowanceId } = await newPass(1)
      const at = (restoring: boolean) =>
        asPlatform(restoring, async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.centre_id', ${JIH}, true)`
          await tx.passUse.create({ data: useOf(allowanceId, -2) })
          await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`
        })
      await expect(at(false)).rejects.toThrow(/product_pass_allowance_not_overdrawn/)
      await expect(at(true)).resolves.toBeUndefined()
    })
  })

  describe('product_gift_voucher', () => {
    it('sets code_hash once and refuses a change, also to null', async () => {
      const { id } = await newVoucher()
      const set = (codeHash: string | null) =>
        asJihApp((tx) => tx.giftVoucher.update({ where: { id }, data: { codeHash, codeLast4: 'K7QX' } }))
      await set(HASH_A)
      await expect(set(HASH_B)).rejects.toThrow(/product_gift_voucher_code_once/)
      await expect(set(null)).rejects.toThrow(/product_gift_voucher_code_once/)
      await set(HASH_A)
    })

    it('lets only a restore change a set code_hash', async () => {
      const { id } = await newVoucher('c'.repeat(64))
      const change = (restoring: boolean) =>
        asPlatform(restoring, async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.centre_id', ${JIH}, true)`
          await tx.giftVoucher.update({ where: { id }, data: { codeHash: 'd'.repeat(64) } })
        })
      await expect(change(false)).rejects.toThrow(/product_gift_voucher_code_once/)
      await expect(change(true)).resolves.toBeUndefined()
    })

    it('holds one voucher per code hash, and any number with none', async () => {
      await newVoucher('e'.repeat(64))
      await expect(newVoucher('e'.repeat(64))).rejects.toThrow(/Unique constraint|product_gift_voucher_code/)
      await newVoucher()
      await newVoucher()
    })

    it('updates only the columns its grant names', async () => {
      const { id } = await newVoucher()
      await expect(
        asJihApp((tx) => tx.giftVoucher.update({ where: { id }, data: { faceValueMinor: 1 } })),
      ).rejects.toThrow(PERMISSION_DENIED)
      await expect(
        asJihApp((tx) => tx.giftVoucher.update({ where: { id }, data: { validUntil: new Date('2030-01-01') } })),
      ).rejects.toThrow(PERMISSION_DENIED)
      const written = await asJihApp((tx) =>
        tx.giftVoucher.update({
          where: { id },
          data: { purchaserProfileId: null, voidedAt: new Date('2026-10-31T10:00:00.000Z') },
          select: { voidedAt: true },
        }),
      )
      expect(written.voidedAt).toEqual(new Date('2026-10-31T10:00:00.000Z'))
    })
  })

  describe('grants', () => {
    it('never deletes what was sold or configured', async () => {
      const { passId, allowanceId } = await newPass(1)
      const { id: voucherId } = await newVoucher()
      const rule = await owner((tx) =>
        tx.discountRule.create({ data: { centreId: JIH, kind: 'percent', value: 2000 }, select: { id: true } }),
      )
      const code = await owner((tx) =>
        tx.discountCode.create({
          data: { centreId: JIH, discountRuleId: rule.id, code: `G-${String(++counter)}-DELETE-ME` },
          select: { id: true },
        }),
      )
      const membership = await owner((tx) =>
        tx.membership.create({
          data: {
            centreId: JIH,
            productId,
            customerProfileId: CUSTOMER,
            startsOn: new Date('2026-10-31'),
            endsOn: new Date('2027-10-30'),
          },
          select: { id: true },
        }),
      )
      const deletes: ((tx: OwnerTx) => Promise<unknown>)[] = [
        (tx: OwnerTx) => tx.product.delete({ where: { id: productId } }),
        (tx: OwnerTx) => tx.pass.delete({ where: { id: passId } }),
        (tx: OwnerTx) => tx.passAllowance.delete({ where: { id: allowanceId } }),
        (tx: OwnerTx) => tx.membership.delete({ where: { id: membership.id } }),
        (tx: OwnerTx) => tx.giftVoucher.delete({ where: { id: voucherId } }),
        (tx: OwnerTx) => tx.discountCode.delete({ where: { id: code.id } }),
        (tx: OwnerTx) => tx.discountRule.delete({ where: { id: rule.id } }),
      ]
      for (const remove of deletes) await expect(asJihApp(remove)).rejects.toThrow(PERMISSION_DENIED)
    })

    it('appends a redemption, moves it to another profile on a merge, and never rewrites or deletes it', async () => {
      const rule = await owner((tx) =>
        tx.discountRule.create({ data: { centreId: JIH, kind: 'amount', value: 5000 }, select: { id: true } }),
      )
      const code = await owner((tx) =>
        tx.discountCode.create({
          data: { centreId: JIH, discountRuleId: rule.id, code: `R-${String(++counter)}-REDEEM` },
          select: { id: true },
        }),
      )
      const order = await owner((tx) =>
        tx.order.create({ data: { ...CZK, customerProfileId: CUSTOMER }, select: { id: true } }),
      )
      const redemption = await asJihApp((tx) =>
        tx.discountCodeRedemption.create({
          data: { centreId: JIH, discountCodeId: code.id, orderId: order.id, customerProfileId: CUSTOMER },
          select: { id: true },
        }),
      )
      const where = { id: redemption.id }
      await expect(asJihApp((tx) => tx.discountCodeRedemption.delete({ where }))).rejects.toThrow(PERMISSION_DENIED)
      await expect(
        asJihApp((tx) => tx.discountCodeRedemption.update({ where, data: { orderId: order.id } })),
      ).rejects.toThrow(PERMISSION_DENIED)
      const moved = await asJihApp((tx) =>
        tx.discountCodeRedemption.update({
          where,
          data: { customerProfileId: PEOPLE_IDS.jihTrusted },
          select: { customerProfileId: true },
        }),
      )
      expect(moved.customerProfileId).toBe(PEOPLE_IDS.jihTrusted)
    })

    it('prunes a code attempt, which is not append-only', async () => {
      await asJihApp(async (tx) => {
        const { id } = await tx.codeAttempt.create({ data: { centreId: JIH, ipHash: 'f'.repeat(64) } })
        await tx.codeAttempt.delete({ where: { id } })
      })
    })
  })

  describe('product CHECKs', () => {
    const pass = { kind: 'pass' as const, priceMinor: 1000, vatRateBp: 2100 }
    const voucher = { kind: 'gift_voucher' as const, priceMinor: 1000, vatRateBp: 0, voucherValueMinor: 1000 }
    const membership = () => ({
      kind: 'membership' as const,
      priceMinor: 1000,
      vatRateBp: 2100,
      periodMonths: 12,
      grantsGroupId: groupId,
    })
    const create = (data: Omit<Prisma.ProductUncheckedCreateInput, 'centreId' | 'name'>) =>
      asJihApp((tx) => tx.product.create({ data: { ...data, centreId: JIH, name: 'P' } }))

    it('takes a row of each kind', async () => {
      await create(pass)
      await create({ ...pass, validityMonths: 6 })
      await create({ ...pass, validUntilDate: new Date('2027-06-30') })
      await create(voucher)
      await create(membership())
      await create({ ...membership(), periodMonths: 1 })
      await create({ ...membership(), periodMonths: 6 })
      await create({ ...membership(), periodMonths: 36 })
      await create({ ...membership(), freeTimeActivityId: activityId, freeMinutesPerPeriod: 120, horizonDays: 30 })
    })

    it.each<[string, () => Omit<Prisma.ProductUncheckedCreateInput, 'centreId' | 'name'>, RegExp]>([
      ['a price of 0', () => ({ ...pass, priceMinor: 0 }), /product_price/],
      ['a negative VAT rate', () => ({ ...pass, vatRateBp: -1 }), /product_vat_rate/],
      ['validity months outside the list', () => ({ ...pass, validityMonths: 2 }), /product_validity_months/],
      [
        'both kinds of validity',
        () => ({ ...pass, validityMonths: 6, validUntilDate: new Date('2027-06-30') }),
        /product_one_validity/,
      ],
      ['a pass with a period', () => ({ ...pass, periodMonths: 1 }), /product_kind_columns/],
      ['a pass granting a group', () => ({ ...pass, grantsGroupId: groupId }), /product_kind_columns/],
      ['a pass with a horizon', () => ({ ...pass, horizonDays: 30 }), /product_kind_columns/],
      ['a pass with free minutes', () => ({ ...pass, freeMinutesPerPeriod: 60 }), /product_kind_columns/],
      ['a pass with a voucher value', () => ({ ...pass, voucherValueMinor: pass.priceMinor }), /product_kind_columns/],
      ['a membership with no period', () => ({ ...membership(), periodMonths: null }), /product_kind_columns/],
      ['a membership with no group', () => ({ ...membership(), grantsGroupId: null }), /product_kind_columns/],
      ['a membership period under 1', () => ({ ...membership(), periodMonths: 0 }), /product_period_months/],
      ['a membership period over 36', () => ({ ...membership(), periodMonths: 37 }), /product_period_months/],
      ['a membership with validity', () => ({ ...membership(), validityMonths: 6 }), /product_kind_columns/],
      ['free minutes with no activity', () => ({ ...membership(), freeMinutesPerPeriod: 60 }), /product_kind_columns/],
      [
        'a free activity with no minutes',
        () => ({ ...membership(), freeTimeActivityId: activityId }),
        /product_kind_columns/,
      ],
      ['a voucher with VAT', () => ({ ...voucher, vatRateBp: 2100 }), /product_kind_columns/],
      ['a voucher with no value', () => ({ ...voucher, voucherValueMinor: null }), /product_kind_columns/],
      ['a voucher value off its price', () => ({ ...voucher, voucherValueMinor: 999 }), /product_voucher_value/],
      ['a voucher with a period', () => ({ ...voucher, periodMonths: 12 }), /product_kind_columns/],
    ])('refuses %s', async (_name, row, guard) => {
      await expect(create(row())).rejects.toThrow(guard)
    })

    it('refuses the rest of what cannot hold', async () => {
      const { passId } = await newPass(1)
      const base = { centreId: JIH, passId, minutesPerUse: 60, usesGranted: 1, valuePerUseMinor: 0 }
      const refusals: [(tx: OwnerTx) => Promise<unknown>, RegExp][] = [
        [
          (tx) =>
            tx.productPassItem.create({ data: { centreId: JIH, productId, activityId, uses: 0, minutesPerUse: 60 } }),
          /product_pass_item_uses/,
        ],
        [
          (tx) =>
            tx.productPassItem.create({ data: { centreId: JIH, productId, activityId, uses: 1, minutesPerUse: 0 } }),
          /product_pass_item_minutes/,
        ],
        [(tx) => tx.passAllowance.create({ data: { ...base, activityId, usesGranted: -1 } }), /allowance_uses/],
        [(tx) => tx.passAllowance.create({ data: { ...base, activityId, minutesPerUse: 0 } }), /allowance_minutes/],
        [(tx) => tx.passAllowance.create({ data: { ...base, activityId, valuePerUseMinor: -1 } }), /allowance_value/],
        [
          (tx) => tx.discountRule.create({ data: { centreId: JIH, kind: 'percent', value: 10_001 } }),
          /pricing_discount_rule_value/,
        ],
        [
          (tx) => tx.discountRule.create({ data: { centreId: JIH, kind: 'amount', value: -1 } }),
          /pricing_discount_rule_value/,
        ],
        [
          (tx) =>
            tx.pass.create({
              data: {
                centreId: JIH,
                productId,
                holderProfileId: CUSTOMER,
                validFrom: new Date('2026-10-31'),
                validUntil: new Date('2026-10-30'),
              },
            }),
          /product_pass_window/,
        ],
        [
          (tx) =>
            tx.membership.create({
              data: {
                centreId: JIH,
                productId,
                customerProfileId: CUSTOMER,
                startsOn: new Date('2026-10-31'),
                endsOn: new Date('2026-10-30'),
              },
            }),
          /product_membership_window/,
        ],
      ]
      for (const [write, guard] of refusals) await expect(asJihApp(write)).rejects.toThrow(guard)
      await asJihApp((tx) => tx.discountRule.create({ data: { centreId: JIH, kind: 'amount', value: 10_001 } }))
    })
  })

  describe('product_discount_code', () => {
    it('is case-insensitive: unique and found whatever the case', async () => {
      const rule = await owner((tx) =>
        tx.discountRule.create({ data: { centreId: JIH, kind: 'percent', value: 2000 }, select: { id: true } }),
      )
      const data = { centreId: JIH, discountRuleId: rule.id }
      await asJihApp((tx) => tx.discountCode.create({ data: { ...data, code: 'JARO20-7KQ4M2XP9T3H' } }))
      await expect(
        asJihApp((tx) => tx.discountCode.create({ data: { ...data, code: 'jaro20-7kq4m2xp9t3h' } })),
      ).rejects.toThrow(/Unique constraint/)
      const found = await asJihApp((tx) =>
        tx.discountCode.findFirst({ where: { code: 'jaro20-7KQ4m2xp9t3h' }, select: { code: true } }),
      )
      expect(found).toEqual({ code: 'JARO20-7KQ4M2XP9T3H' })
    })
  })

  describe('payment', () => {
    const paymentOf = (data: Partial<Prisma.PaymentUncheckedCreateInput>): Prisma.PaymentUncheckedCreateInput => ({
      ...CZK,
      customerProfileId: CUSTOMER,
      tender: 'cash',
      status: 'paid',
      amountMinor: 10_000,
      ...data,
    })
    const create = (data: Partial<Prisma.PaymentUncheckedCreateInput>) =>
      asJihApp((tx) => tx.payment.create({ data: paymentOf(data) }))
    let gateway: Partial<Prisma.PaymentUncheckedCreateInput>

    beforeAll(async () => {
      const account = await owner((tx) =>
        tx.paymentGatewayAccount.create({
          data: {
            centreId: JIH,
            provider: 'comgate',
            merchantId: 'guards-merchant',
            secretCiphertext: Buffer.from('not-real'),
            keyRef: 'dev-placeholder',
            archivedAt: new Date(),
          },
          select: { id: true },
        }),
      )
      gateway = { tender: 'gateway', provider: 'comgate', gatewayAccountId: account.id, status: 'pending' }
    })

    it('ties tender voucher to its voucher, both ways', async () => {
      const { id: giftVoucherId } = await newVoucher()
      await expect(create({ tender: 'voucher' })).rejects.toThrow(/payment_voucher_tender/)
      await expect(create({ tender: 'cash', giftVoucherId })).rejects.toThrow(/payment_voucher_tender/)
      await create({ tender: 'voucher', giftVoucherId })
    })

    it('reserves only on a gateway payment, each pair set together', async () => {
      const { id: reservedVoucherId } = await newVoucher()
      const { allowanceId: reservedAllowanceId } = await newPass(3)
      const refused: [Partial<Prisma.PaymentUncheckedCreateInput>, RegExp][] = [
        [{ reservedVoucherId, reservedVoucherMinor: 100 }, /payment_voucher_reserved/],
        [{ reservedAllowanceId, reservedUses: 1 }, /payment_uses_reserved/],
        [{ ...gateway, reservedVoucherId }, /payment_voucher_reserved/],
        [{ ...gateway, reservedVoucherMinor: 100 }, /payment_voucher_reserved/],
        [{ ...gateway, reservedVoucherId, reservedVoucherMinor: -1 }, /payment_voucher_reserved/],
        [{ ...gateway, reservedAllowanceId }, /payment_uses_reserved/],
        [{ ...gateway, reservedUses: 1 }, /payment_uses_reserved/],
        [{ ...gateway, reservedAllowanceId, reservedUses: -1 }, /payment_uses_reserved/],
      ]
      for (const [data, guard] of refused) await expect(create(data)).rejects.toThrow(guard)
      await create({ ...gateway, reservedVoucherId, reservedVoucherMinor: 100, reservedAllowanceId, reservedUses: 1 })
    })
  })

  it('offers a pass and a voucher on a new activity by default', async () => {
    const activities = await owner((tx) => tx.activity.findMany({ select: { paymentMethods: true, bookable: true } }))
    expect(activities.length).toBeGreaterThan(0)
    for (const activity of activities) {
      expect(activity).toEqual({ paymentMethods: ['gateway', 'credit', 'pass', 'voucher'], bookable: true })
    }
  })
})
