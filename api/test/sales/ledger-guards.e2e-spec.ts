import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'

import { LedgerAccountKind, Prisma, Tender } from '../../generated/prisma'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { moneyRows } from '../customer-data/money-fixtures'
import { cardBooking, createCardTestApp } from '../customer-desk/card-fixtures'
import { jihStaffId } from '../customer-desk/desk-fixtures'
import { readPgSmokeRun } from '../pg-db'
import { asApp, inCentre, OwnerTx } from '../utils/centre.utils'
import { JIH } from '../utils/my-bookings.utils'

const PERMISSION_DENIED = /permission denied/
const CUSTOMER = PEOPLE_IDS.jihCustomer
const CZK = { centreId: JIH, currency: 'CZK' as const }

/**
 * Payments design §3.2 and plan T0, as the runtime role unless a test says otherwise: what the database itself refuses,
 * so a bug in a service cannot unbalance the ledger or rewrite an issued document.
 */
describe('Ledger and billing guards', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let orderId: string

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    const staffId = await jihStaffId(db, 'test-reception')
    ;({ orderId } = await inCentre(db, JIH, async (tx) => {
      const booked = await cardBooking(tx, {
        profileId: CUSTOMER,
        startsAt: new Date('2026-11-12T09:00:00.000Z'),
        status: 'confirmed_unpaid',
      })
      await moneyRows(tx, { ...booked, profileId: CUSTOMER, staffId, updatedBy: 'seed', note: 'seed' })
      return booked
    }))
  })

  afterAll(async () => {
    await app.close()
  })

  /** The system account of a kind, created as the first posting would. */
  const systemAccount = async (tx: OwnerTx, kind: LedgerAccountKind): Promise<string> => {
    const found = await tx.ledgerAccount.findFirst({ where: { kind }, select: { id: true } })
    return (found ?? (await tx.ledgerAccount.create({ data: { ...CZK, kind }, select: { id: true } }))).id
  }

  const post = async (tx: OwnerTx, entries: { accountId: string; amountMinor: number }[]): Promise<void> => {
    const { id } = await tx.ledgerTransaction.create({
      data: { ...CZK, kind: 'order_adjustment', actorKind: 'system', occurredAt: new Date() },
    })
    await tx.ledgerEntry.createMany({
      data: entries.map((entry) => ({ ...entry, centreId: JIH, transactionId: id })),
    })
  }

  /** As bts_platform, the role a restore runs as; `restoring` is the flag only pass 2 of a restore sets. */
  const asPlatform = <T>(restoring: boolean, fn: (tx: OwnerTx) => Promise<T>): Promise<T> =>
    db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE bts_platform`
      if (restoring) await tx.$executeRaw`SELECT set_config('app.platform_restore', 'on', true)`
      return fn(tx)
    })

  const asJihApp = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => asApp(db, JIH, fn)

  /**
   * A deferred guard, three ways: the writes themselves pass; the check PostgreSQL runs at commit refuses them; and a real
   * commit keeps nothing. Real PostgreSQL also rejects that commit. PGlite cannot show it: pglite-prisma-adapter drops the
   * error of a failed COMMIT, so the promise resolves there while the transaction rolls back.
   */
  const expectRefusedAtCommit = async (write: (tx: OwnerTx) => Promise<void>, guard: RegExp): Promise<void> => {
    const entries = () => inCentre(db, JIH, (tx) => tx.ledgerEntry.count())
    const before = await entries()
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
    expect(await entries()).toBe(before)
  }

  describe('ledger', () => {
    it('refuses an unbalanced transaction at commit, not at the insert', async () => {
      await expectRefusedAtCommit(async (tx) => {
        await post(tx, [
          { accountId: await systemAccount(tx, 'cash'), amountMinor: 100 },
          { accountId: await systemAccount(tx, 'revenue'), amountMinor: -99 },
        ])
      }, /ledger_transaction_balanced/)
    })

    it('takes a balanced transaction', async () => {
      const count = await asJihApp(async (tx) => {
        await post(tx, [
          { accountId: await systemAccount(tx, 'cash'), amountMinor: 100 },
          { accountId: await systemAccount(tx, 'revenue'), amountMinor: -100 },
        ])
        return tx.ledgerEntry.count()
      })
      expect(count).toBeGreaterThan(0)
    })

    it('refuses a customer_credit account above 0 at commit, and takes it back to exactly 0', async () => {
      const profileId = PEOPLE_IDS.jihTrusted
      const creditOf = async (tx: OwnerTx): Promise<string> => {
        const found = await tx.ledgerAccount.findFirst({
          where: { customerProfileId: profileId },
          select: { id: true },
        })
        if (found) return found.id
        const data = { ...CZK, kind: 'customer_credit' as const, customerProfileId: profileId }
        return (await tx.ledgerAccount.create({ data, select: { id: true } })).id
      }
      await expectRefusedAtCommit(async (tx) => {
        await post(tx, [
          { accountId: await creditOf(tx), amountMinor: 100 },
          { accountId: await systemAccount(tx, 'revenue'), amountMinor: -100 },
        ])
      }, /ledger_credit_not_negative/)

      await asJihApp(async (tx) => {
        const accountId = await creditOf(tx)
        const revenue = await systemAccount(tx, 'revenue')
        await post(tx, [
          { accountId: revenue, amountMinor: 100 },
          { accountId, amountMinor: -100 },
        ])
        await post(tx, [
          { accountId, amountMinor: 100 },
          { accountId: revenue, amountMinor: -100 },
        ])
      })
    })

    it.each(['ledger_entry', 'ledger_transaction', 'payment_part'])(
      'refuses UPDATE and DELETE on %s',
      async (table) => {
        await expect(
          asJihApp((tx) => tx.$executeRawUnsafe(`UPDATE "${table}" SET deleted_at = now()`)),
        ).rejects.toThrow(PERMISSION_DENIED)
        await expect(asJihApp((tx) => tx.$executeRawUnsafe(`DELETE FROM "${table}"`))).rejects.toThrow(
          PERMISSION_DENIED,
        )
      },
    )

    it.each(['payment', 'payment_refund', 'billing_document', 'payment_gateway_event', 'ledger_account'])(
      'refuses DELETE on %s',
      async (table) => {
        await expect(asJihApp((tx) => tx.$executeRawUnsafe(`DELETE FROM "${table}"`))).rejects.toThrow(
          PERMISSION_DENIED,
        )
      },
    )

    it('refuses a zero entry, and an account whose owner does not fit its kind', async () => {
      await expect(
        asJihApp(async (tx) => post(tx, [{ accountId: await systemAccount(tx, 'cash'), amountMinor: 0 }])),
      ).rejects.toThrow(/ledger_entry_amount/)
      const refused = [
        { kind: 'customer_credit' as const },
        { kind: 'order' as const },
        { kind: 'benefit_provider' as const },
        { kind: 'gift_voucher' as const },
        { kind: 'write_off' as const, customerProfileId: CUSTOMER },
        { kind: 'order' as const, orderId, customerProfileId: CUSTOMER },
      ]
      for (const data of refused) {
        await expect(asJihApp((tx) => tx.ledgerAccount.create({ data: { ...CZK, ...data } }))).rejects.toThrow(
          /ledger_account_owner/,
        )
      }
    })

    it('holds one system account per kind and one account per owner', async () => {
      const taken = [{ kind: 'cash' as const }, { kind: 'order' as const, orderId }]
      for (const data of taken) {
        await expect(asJihApp((tx) => tx.ledgerAccount.create({ data: { ...CZK, ...data } }))).rejects.toThrow(
          /Unique constraint|ledger_account_one/,
        )
      }
    })

    it('lets the platform role write the ledger: a restore replaces it as a unit', async () => {
      const [row] = await asPlatform(
        false,
        (tx) =>
          tx.$queryRaw<{ update: boolean; delete: boolean }[]>`
          SELECT has_table_privilege('bts_platform', 'ledger_entry', 'UPDATE') AS "update",
                 has_table_privilege('bts_platform', 'ledger_entry', 'DELETE') AS "delete"`,
      )
      expect(row).toEqual({ update: true, delete: true })
    })
  })

  describe('payments', () => {
    const paymentData = (tender: Tender, more: Partial<Prisma.PaymentUncheckedCreateInput> = {}) => ({
      ...CZK,
      customerProfileId: CUSTOMER,
      tender,
      status: 'created' as const,
      amountMinor: 100,
      ...more,
    })

    it('refuses a gateway payment without provider and account, and desk money with them', async () => {
      await expect(asJihApp((tx) => tx.payment.create({ data: paymentData('gateway') }))).rejects.toThrow(
        /payment_gateway_tender/,
      )
      await expect(
        asJihApp((tx) => tx.payment.create({ data: paymentData('cash', { provider: 'comgate' }) })),
      ).rejects.toThrow(/payment_gateway_tender/)
    })

    it('refuses an amount of zero', async () => {
      await expect(
        asJihApp((tx) => tx.payment.create({ data: paymentData('cash', { amountMinor: 0 }) })),
      ).rejects.toThrow(/payment_amount/)
    })

    it('holds one live payment per held order, and frees it once the payment ends', async () => {
      const held = paymentData('cash', { heldOrderId: orderId })
      const { id } = await asJihApp((tx) => tx.payment.create({ data: held }))
      await expect(asJihApp((tx) => tx.payment.create({ data: held }))).rejects.toThrow(
        /Unique constraint|payment_one_live_for_held_order/,
      )
      await asJihApp((tx) => tx.payment.update({ where: { id }, data: { status: 'failed' } }))
      const next = await asJihApp((tx) => tx.payment.create({ data: held }))
      await asJihApp((tx) => tx.payment.update({ where: { id: next.id }, data: { status: 'cancelled' } }))
    })

    it('takes one clientRequestId per tender: a split desk request is two payments, a double tap is refused', async () => {
      const clientRequestId = randomUUID()
      await asJihApp(async (tx) => {
        await tx.payment.create({ data: paymentData('cash', { clientRequestId, status: 'paid' }) })
        await tx.payment.create({ data: paymentData('card_terminal', { clientRequestId, status: 'paid' }) })
      })
      await expect(
        asJihApp((tx) => tx.payment.create({ data: paymentData('cash', { clientRequestId, status: 'paid' }) })),
      ).rejects.toThrow(/Unique constraint|payment_client_request/)
    })

    describe('a reservation of credit (credit design §3.2)', () => {
      let gateway: Partial<Prisma.PaymentUncheckedCreateInput>

      beforeAll(async () => {
        const account = await asJihApp((tx) =>
          tx.paymentGatewayAccount.create({
            data: {
              centreId: JIH,
              provider: 'comgate',
              merchantId: 'guards-merchant',
              secretCiphertext: Buffer.from('not-a-secret'),
              keyRef: 'guards-key',
            },
          }),
        )
        gateway = { provider: 'comgate', gatewayAccountId: account.id }
      })

      it('refuses a negative one', async () => {
        await expect(
          asJihApp((tx) =>
            tx.payment.create({ data: paymentData('gateway', { ...gateway, creditReservedMinor: -1 }) }),
          ),
        ).rejects.toThrow(/payment_credit_reserved/)
      })

      it.each<Tender>(['cash', 'card_terminal', 'credit'])(
        'refuses one on %s: only the gateway reserves',
        async (tender) => {
          await expect(
            asJihApp((tx) => tx.payment.create({ data: paymentData(tender, { creditReservedMinor: 100 }) })),
          ).rejects.toThrow(/payment_credit_reserved/)
        },
      )

      it('takes one on a gateway payment, and a credit draw that names no provider', async () => {
        const created = await asJihApp(async (tx) => ({
          reserving: await tx.payment.create({
            data: paymentData('gateway', { ...gateway, creditReservedMinor: 100 }),
          }),
          drawn: await tx.payment.create({ data: paymentData('credit', { status: 'paid' }) }),
        }))
        expect(created.reserving.creditReservedMinor).toBe(100)
        expect(created.drawn).toMatchObject({ tender: 'credit', creditReservedMinor: 0, testCreditVoidedAt: null })
      })

      it('indexes only what a live payment reserves, for creditAvailable', async () => {
        const [index] = await db.$queryRaw<{ indexdef: string }[]>`
          SELECT indexdef FROM pg_indexes WHERE indexname = 'payment_credit_reserved_live'`
        expect(index?.indexdef).toContain('(centre_id, customer_profile_id)')
        expect(index?.indexdef).toContain('credit_reserved_minor > 0')
        expect(index?.indexdef).toMatch(/created.*pending/)
      })
    })
  })

  describe('credit settings (credit design §3.2)', () => {
    const write = (data: Prisma.CentreSettingsUpdateManyMutationInput) =>
      asJihApp((tx) => tx.centreSettings.upsert({ where: { centreId: JIH }, create: { centreId: JIH }, update: data }))

    it('starts off: no presets, no custom amount, no expiry, no payout', async () => {
      expect(await write({})).toMatchObject({
        creditTopUpPresetsMinor: [],
        creditCustomAmountAllowed: false,
        creditCustomMinMinor: null,
        creditCustomMaxMinor: null,
        creditExpiryMonths: null,
        creditPayoutAllowed: false,
      })
    })

    it.each([
      ['no minimum', { creditCustomAmountAllowed: true, creditCustomMaxMinor: 100_000 }],
      ['no maximum', { creditCustomAmountAllowed: true, creditCustomMinMinor: 10_000 }],
      ['a minimum of zero', { creditCustomAmountAllowed: true, creditCustomMinMinor: 0, creditCustomMaxMinor: 100 }],
      [
        'a maximum below the minimum',
        { creditCustomAmountAllowed: true, creditCustomMinMinor: 200, creditCustomMaxMinor: 100 },
      ],
    ])('refuses a custom amount with %s', async (_case, data) => {
      await expect(write({ creditCustomMinMinor: null, creditCustomMaxMinor: null, ...data })).rejects.toThrow(
        /centre_settings_credit_custom/,
      )
    })

    it('takes a custom amount with a range of one value, and a range nobody can use while it is off', async () => {
      await write({ creditCustomAmountAllowed: true, creditCustomMinMinor: 100, creditCustomMaxMinor: 100 })
      await write({ creditCustomAmountAllowed: false, creditCustomMinMinor: null, creditCustomMaxMinor: null })
    })

    it.each([2, 121, 0, -3])('refuses an expiry of %i months', async (creditExpiryMonths) => {
      await expect(write({ creditExpiryMonths })).rejects.toThrow(/centre_settings_credit_expiry/)
    })

    it.each([3, 120, null])('takes an expiry of %p months', async (creditExpiryMonths) => {
      const written = await write({ creditExpiryMonths })
      expect(written.creditExpiryMonths).toBe(creditExpiryMonths)
    })

    it.each([
      ['seven presets', [1, 2, 3, 4, 5, 6, 7]],
      ['a preset of zero', [50_000, 0]],
      ['a negative preset', [-100]],
    ])('refuses %s', async (_case, creditTopUpPresetsMinor) => {
      await expect(write({ creditTopUpPresetsMinor })).rejects.toThrow(/centre_settings_credit_presets/)
    })

    it.each<[number[]]>([[[1, 2, 3, 4, 5, 6]], [[]]])('takes the presets %j', async (creditTopUpPresetsMinor) => {
      const written = await write({ creditTopUpPresetsMinor })
      expect(written.creditTopUpPresetsMinor).toEqual(creditTopUpPresetsMinor)
    })
  })

  it('offers credit on a new activity by default', async () => {
    const activities = await inCentre(db, JIH, (tx) => tx.activity.findMany({ select: { paymentMethods: true } }))
    expect(activities.length).toBeGreaterThan(0)
    for (const { paymentMethods } of activities) expect(paymentMethods).toEqual(['gateway', 'credit'])
  })

  describe('billing_document', () => {
    let paymentCounter = 0

    const newDocument = async (more: Partial<Prisma.BillingDocumentUncheckedCreateInput> = {}): Promise<string> => {
      paymentCounter += 1
      const { id } = await asJihApp((tx) =>
        tx.billingDocument.create({
          data: {
            ...CZK,
            number: `T-${String(paymentCounter)}`,
            kind: 'invoice',
            totalMinor: 100,
            vatBreakdown: [],
            language: 'cs',
            issuedAt: new Date(),
            ...more,
          },
          select: { id: true },
        }),
      )
      return id
    }

    const fileDocument = () =>
      inCentre(db, JIH, async (tx) => {
        const id = randomUUID()
        await tx.document.create({
          data: {
            id,
            centreId: JIH,
            kind: 'invoice_pdf',
            sensitivity: 'internal',
            storageKey: `${JIH}/${id}.pdf`,
            contentType: 'application/pdf',
            byteSize: 1,
            sha256: 'a'.repeat(64),
          },
        })
        return id
      })

    it('refuses an UPDATE of total_minor by privilege as bts_app, and by the trigger as the owner', async () => {
      const id = await newDocument()
      await expect(
        asJihApp((tx) => tx.$executeRaw`UPDATE billing_document SET total_minor = 1 WHERE id = ${id}::uuid`),
      ).rejects.toThrow(PERMISSION_DENIED)
      await expect(
        inCentre(db, JIH, (tx) => tx.$executeRaw`UPDATE billing_document SET total_minor = 1 WHERE id = ${id}::uuid`),
      ).rejects.toThrow(/billing_document_immutable/)
    })

    it('allows rendered_at and document_id once, through the client as the render task writes them', async () => {
      const id = await newDocument()
      const documentId = await fileDocument()
      const first = new Date('2026-11-01T10:00:00.000Z')
      const row = await asJihApp((tx) =>
        tx.billingDocument.update({ where: { id }, data: { renderedAt: first, documentId } }),
      )
      expect(row).toMatchObject({ renderedAt: first, documentId })
      await expect(
        asJihApp((tx) => tx.billingDocument.update({ where: { id }, data: { renderedAt: new Date() } })),
      ).rejects.toThrow(/billing_document_immutable/)
      await expect(
        asJihApp((tx) => tx.billingDocument.update({ where: { id }, data: { documentId: null } })),
      ).rejects.toThrow(/billing_document_immutable/)
    })

    it('keeps buyer and PDF until retainUntil, and lets them go to null after it', async () => {
      const buyer = { name: 'Firma s.r.o.' }
      const clear = { buyer: Prisma.DbNull, documentId: null }
      const inForce = await newDocument({ buyer, retainUntil: new Date('2099-12-31T00:00:00.000Z') })
      await expect(
        asJihApp((tx) => tx.billingDocument.update({ where: { id: inForce }, data: clear })),
      ).rejects.toThrow(/billing_document_immutable/)
      const documentId = await fileDocument()
      const over = await newDocument({ buyer, documentId, retainUntil: new Date('2020-12-31T00:00:00.000Z') })
      await expect(
        asJihApp((tx) => tx.billingDocument.update({ where: { id: over }, data: { buyer: { name: 'Jiná' } } })),
      ).rejects.toThrow(/billing_document_immutable/)
      const cleared = await asJihApp((tx) => tx.billingDocument.update({ where: { id: over }, data: clear }))
      expect(cleared).toMatchObject({ buyer: null, documentId: null })
    })

    it('lets only a restore through: it nulls original_document_id before a delete (plan P7)', async () => {
      const originalDocumentId = await newDocument()
      const id = await newDocument({ kind: 'credit_note', originalDocumentId })
      const nullOriginal = (tx: OwnerTx) =>
        tx.$executeRaw`UPDATE billing_document SET original_document_id = NULL WHERE id = ${id}::uuid`
      await expect(asPlatform(false, nullOriginal)).rejects.toThrow(/billing_document_immutable/)
      await expect(
        asApp(db, JIH, async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.platform_restore', 'on', true)`
          return nullOriginal(tx)
        }),
      ).rejects.toThrow(PERMISSION_DENIED)
      expect(await asPlatform(true, nullOriginal)).toBe(1)
    })

    it('holds one receipt and one invoice per payment, and one credit note per refund', async () => {
      const refund = await inCentre(db, JIH, (tx) =>
        tx.refund.findFirstOrThrow({ select: { id: true, paymentId: true } }),
      )
      const paymentId = refund.paymentId ?? ''
      await newDocument({ kind: 'invoice', paymentId })
      await expect(newDocument({ kind: 'invoice', paymentId })).rejects.toThrow(
        /Unique constraint|billing_document_one_per_payment/,
      )
      await expect(newDocument({ kind: 'receipt', paymentId })).rejects.toThrow(
        /Unique constraint|billing_document_one_per_payment/,
      )
      await newDocument({ kind: 'credit_note', refundId: refund.id })
      await expect(newDocument({ kind: 'credit_note', refundId: refund.id })).rejects.toThrow(
        /Unique constraint|billing_document_one_credit_note/,
      )
    })
  })

  describe('number series', () => {
    const series = { centreId: JIH, kind: 'receipt' as const, pattern: 'D{YYYY}-{NNNNN}', startNumber: 1 }
    let id: string

    beforeAll(async () => {
      ;({ id } = await inCentre(db, JIH, (tx) =>
        tx.numberSeries.create({ data: { ...series, year: 2026, nextNumber: 50 }, select: { id: true } }),
      ))
    })

    it('goes up, refuses a decrease, and takes a decrease with a higher year', async () => {
      const update = (data: { nextNumber: number; year?: number }) =>
        asJihApp((tx) => tx.numberSeries.update({ where: { id }, data, select: { nextNumber: true, year: true } }))
      await expect(update({ nextNumber: 51 })).resolves.toEqual({ nextNumber: 51, year: 2026 })
      await expect(update({ nextNumber: 50 })).rejects.toThrow(/number_series_only_up/)
      await expect(update({ nextNumber: 1, year: 2027 })).resolves.toEqual({ nextNumber: 1, year: 2027 })
    })

    it('lets only a restore lower it', async () => {
      const lower = (tx: OwnerTx) =>
        tx.$executeRaw`UPDATE billing_number_series SET next_number = 0 WHERE id = ${id}::uuid`
      await expect(asPlatform(false, lower)).rejects.toThrow(/number_series_only_up/)
      expect(await asPlatform(true, lower)).toBe(1)
    })
  })

  it('keeps a held payment reachable from the order as heldPayments (plan P5)', async () => {
    const rows = await asJihApp((tx) =>
      tx.order.findMany({ where: { id: orderId, heldPayments: { none: { status: { in: ['created', 'pending'] } } } } }),
    )
    expect(rows.map((row) => row.id)).toEqual([orderId])
  })
})
