import request from 'supertest'

import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { postLedger } from '../../src/sales/ledger/posting'
import { mayServe, splitByTender, tenderRefund, walkParts } from '../../src/sales/refunds/refund-split'
import { deskProfile } from '../customer-desk/card-fixtures'
import { anonymiseProfile } from '../utils/anonymised.utils'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { JIH, RefundFixtures, refundFixtures } from './refund-fixtures'

const CREDIT = { target: 'credit', reason: 'closure' }
const ORIGINAL = { target: 'original_method', reason: 'customer_request' }

/**
 * Payments design §2.7, §5.6, plan T2: a refund the system used to refuse is a real refund. The money walk, its target,
 * its posting and its credit note, through the desk's cancel and no-show and the customer's own cancellation.
 */
describe('Refunds', () => {
  let f: RefundFixtures

  const newProfile = (lastName: string) =>
    f.onJih((tx) => deskProfile(tx, { firstName: 'QE', lastName, phoneE164: null }))
  const setPolicyTarget = (refundTarget: 'credit' | 'original_method') =>
    f.onJih((tx) =>
      tx.cancellationPolicy.updateMany({ where: { centreId: JIH, archivedAt: null }, data: { refundTarget } }),
    )
  /** A flat fee at any time before the start, on the policy every fixture booking points to. */
  const withFee = async <T>(feeValue: number, fn: () => Promise<T>): Promise<T> => {
    const tier = await f.onJih(async (tx) => {
      const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null } })
      return tx.cancellationTier.create({
        data: {
          centreId: JIH,
          policyId: policy.id,
          beforeStart: 36500,
          beforeStartUnit: 'days',
          feeKind: 'fixed',
          feeValue,
        },
      })
    })
    try {
      return await fn()
    } finally {
      await f.onJih((tx) => tx.cancellationTier.update({ where: { id: tier.id }, data: { deletedAt: new Date() } }))
    }
  }
  const customerCancel = (bookingId: string, expectedFeeMinor: number) =>
    request(f.app.getHttpServer())
      .post(centreUrl('jih', `/me/bookings/${bookingId}/cancel`))
      .set(getAuthHeader('test-customer'))
      .send({ expectedFeeMinor })
  const customerPreview = async (bookingId: string) =>
    (
      await request(f.app.getHttpServer())
        .get(centreUrl('jih', `/me/bookings/${bookingId}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
    ).body as { cancellation: { allowed: boolean; reason: string | null; refundMinor: number } }
  const creditNotesOf = (refundIds: string[]) =>
    f.onJih((tx) =>
      tx.billingDocument.findMany({
        where: { centreId: JIH, refundId: { in: refundIds }, kind: 'credit_note' },
        select: { refundId: true, totalMinor: true, originalDocumentId: true, testMode: true },
      }),
    )

  beforeAll(async () => {
    f = await refundFixtures()
  })

  afterEach(async () => {
    jest.useRealTimers()
    await setPolicyTarget('credit')
  })

  afterAll(async () => {
    await f.app.close()
  })

  describe('the pure rows (credit design §8.1)', () => {
    it('names each tender: credit money goes to credit only, and a customer cannot get cash or a terminal refund', () => {
      expect(tenderRefund('credit')).toMatchObject({
        initiators: ['staff', 'customer'],
        onlyToCredit: true,
        bucket: null,
      })
      // Voucher money goes back on the voucher whatever the target says: served, and the writer ignores the target.
      expect(mayServe(['voucher'], 'credit', 'staff')).toBe(true)
      expect(mayServe(['voucher'], 'original_method', 'staff')).toBe(true)
      expect(mayServe(['voucher'], 'original_method', 'customer')).toBe(true)
      expect(mayServe(['voucher'], 'original_method', 'system')).toBe(false)
      expect(mayServe(['credit'], 'credit', 'staff')).toBe(true)
      expect(mayServe(['credit'], 'original_method', 'staff')).toBe(true)
      expect(mayServe(['credit'], 'original_method', 'customer')).toBe(true)
      expect(mayServe(['credit', 'cash'], 'original_method', 'customer')).toBe(false)
      expect(mayServe(['imported'], 'original_method', 'customer')).toBe(true)
      expect(mayServe(['cash'], 'original_method', 'customer')).toBe(false)
      expect(mayServe(['card_terminal'], 'original_method', 'customer')).toBe(false)
      expect(mayServe(['gateway'], 'original_method', 'customer')).toBe(true)
      expect(mayServe(['gateway', 'cash'], 'original_method', 'customer')).toBe(false)
      expect(mayServe(['cash', 'card_terminal', 'gateway'], 'original_method', 'staff')).toBe(true)
      expect(mayServe(['cash'], 'original_method', 'system')).toBe(false)
      expect(mayServe(['gateway'], 'original_method', 'system')).toBe(true)
      expect(mayServe(['cash'], 'credit', 'customer')).toBe(true)
      expect(mayServe(['gateway'], 'credit', 'system')).toBe(false)
    })

    it('walks newest first and reports what no payment backs, rather than inventing a refund', () => {
      const part = {
        orderId: 'o',
        orderDuePartId: 'p',
        bookingId: 'b',
        purpose: 'charge' as const,
        importedDebt: false,
        bookingStatus: 'cancelled' as const,
      }
      const walk = walkParts(
        [
          { ...part, paymentId: 'new', tender: 'gateway', remainingMinor: 100 },
          { ...part, paymentId: 'old', tender: 'cash', remainingMinor: 300 },
        ],
        500,
      )
      expect(walk.slices.map((s) => [s.paymentId, s.amountMinor])).toEqual([
        ['new', 100],
        ['old', 300],
      ])
      expect(walk.unbackedMinor).toBe(100)
      expect(splitByTender(walk.slices)).toEqual({
        gatewayMinor: 100,
        cashMinor: 300,
        terminalMinor: 0,
        voucherMinor: 0,
        creditMinor: 0,
        importedMinor: 0,
      })
    })
  })

  describe('to credit', () => {
    it('staff cancel a paid booking: credit up, the order at zero, a credit note, an audit line with no note', async () => {
      const profile = await newProfile('Kredit')
      const fixture = await f.booking(37000, profile)
      const paymentId = await f.pay(fixture, 'cash', 37000)
      const res = await f.act(fixture, 'cancel', {
        refund: { ...CREDIT, target: 'credit', reason: 'other', note: 'Praskla voda' },
      })
      expect(res.status).toBe(200)
      expect(res.body.status).toBe('cancelled')

      const [refund] = await f.refundsOf({ bookingId: fixture.bookingId })
      expect(refund).toEqual(
        expect.objectContaining({
          paymentId,
          target: 'credit',
          tender: null,
          status: 'accepted',
          reason: 'other',
          note: 'Praskla voda',
          amountMinor: 37000,
          roundingMinor: 0,
          actorKind: 'staff',
          acceptedAt: expect.any(Date),
        }),
      )
      expect(await f.creditOf(profile)).toBe(37000)
      expect(await f.orderBalance(fixture.orderId)).toBe(0)
      expect(await f.ledgerSum()).toBe(0)
      expect(await creditNotesOf([refund?.id ?? ''])).toEqual([
        { refundId: refund?.id, totalMinor: 37000, originalDocumentId: expect.any(String), testMode: false },
      ])
      const audit = await f.onJih((tx) =>
        tx.auditLogEntry.findFirstOrThrow({ where: { entityType: 'Refund', entityId: refund?.id ?? '' } }),
      )
      expect(audit.newValues).toEqual(
        expect.objectContaining({ amountMinor: 37000, target: 'credit', reason: 'other', hasNote: true, tender: null }),
      )
      expect(JSON.stringify([audit.oldValues, audit.newValues])).not.toContain('Praskla')
    })

    it('the customer cancels with a fee: the fee stays, the rest goes to credit, nothing is owed', async () => {
      const fixture = await f.booking(40000)
      await f.pay(fixture, 'card_terminal', 40000)
      const before = await f.creditOf(PEOPLE_IDS.jihCustomer)
      await withFee(10000, async () => {
        expect((await customerPreview(fixture.bookingId)).cancellation).toEqual(
          expect.objectContaining({ allowed: true, reason: null, refundMinor: 30000 }),
        )
        await customerCancel(fixture.bookingId, 10000).expect(200)
      })
      expect(await f.refundsOf({ bookingId: fixture.bookingId })).toEqual([
        expect.objectContaining({
          target: 'credit',
          status: 'accepted',
          reason: 'customer_cancelled',
          amountMinor: 30000,
          staffId: null,
          actorKind: 'customer',
        }),
      ])
      expect((await f.creditOf(PEOPLE_IDS.jihCustomer)) - before).toBe(30000)
      expect(await f.orderBalance(fixture.orderId)).toBe(0)
      const entered = await f.onJih((tx) =>
        tx.auditLogEntry.count({
          where: { entityType: 'Refund', newValues: { path: ['amountMinor'], equals: 30000 } },
        }),
      )
      expect(entered).toBe(0)
    })

    it('an anonymised customer is offered no credit, and can still be refunded to where the money came from', async () => {
      const profile = await newProfile('Anonym')
      const fixture = await f.booking(30000, profile)
      await f.pay(fixture, 'cash', 30000)
      await f.onJih((tx) => anonymiseProfile(tx, profile, new Date()))
      const { cancel } = (await f.panel(fixture.bookingId)).actions
      expect(cancel).toEqual(
        expect.objectContaining({
          refundMinor: 30000,
          refundCreditAllowed: false,
          refundSplit: {
            gatewayMinor: 0,
            cashMinor: 30000,
            terminalMinor: 0,
            voucherMinor: 0,
            creditMinor: 0,
            importedMinor: 0,
          },
        }),
      )
      const refused = await f.act(fixture, 'cancel', { refund: CREDIT })
      expect({ status: refused.status, code: refused.body.code }).toEqual({ status: 409, code: 'REFUND_UNAVAILABLE' })
      expect(await f.refundsOf({ bookingId: fixture.bookingId })).toEqual([])
      expect(await f.statusOf(fixture.bookingId)).toBe('confirmed_paid')
      expect((await f.act(fixture, 'cancel', { refund: ORIGINAL })).status).toBe(200)
      expect(await f.refundsOf({ bookingId: fixture.bookingId })).toEqual([
        expect.objectContaining({ tender: 'cash', status: 'accepted' }),
      ])
      expect(await f.creditOf(profile)).toBe(0)
    })
  })

  describe('to the original method', () => {
    it('gateway money stays pending for the worker, with no credit note and no call', async () => {
      const fixture = await f.booking(30000)
      const paymentId = await f.payByGateway(fixture, 30000)
      const before = await f.accountSum('gateway_clearing')
      const res = await f.act(fixture, 'cancel', { refund: ORIGINAL })
      expect(res.status).toBe(200)
      const [refund] = await f.refundsOf({ bookingId: fixture.bookingId })
      expect(refund).toEqual(
        expect.objectContaining({
          paymentId,
          tender: 'gateway',
          status: 'pending',
          target: 'original_method',
          acceptedAt: null,
          amountMinor: 30000,
        }),
      )
      expect((await f.accountSum('gateway_clearing')) - before).toBe(-30000)
      expect(await creditNotesOf([refund?.id ?? ''])).toEqual([])
      expect(await f.orderBalance(fixture.orderId)).toBe(0)
    })

    it('the customer: gateway money goes back by itself; desk money says "at the reception"', async () => {
      await setPolicyTarget('original_method')
      const online = await f.booking(20000)
      await f.payByGateway(online, 20000)
      expect((await customerPreview(online.bookingId)).cancellation.allowed).toBe(true)
      await customerCancel(online.bookingId, 0).expect(200)
      expect(await f.refundsOf({ bookingId: online.bookingId })).toEqual([
        expect.objectContaining({ tender: 'gateway', status: 'pending', reason: 'customer_cancelled' }),
      ])

      for (const tender of ['cash', 'card_terminal'] as const) {
        const desk = await f.booking(20000)
        await f.pay(desk, tender, 20000)
        expect((await customerPreview(desk.bookingId)).cancellation).toEqual(
          expect.objectContaining({ allowed: false, reason: 'refund_unavailable', refundMinor: 20000 }),
        )
        const refused = await customerCancel(desk.bookingId, 0).expect(409)
        expect(refused.body).toEqual({
          statusCode: 409,
          code: 'REFUND_UNAVAILABLE',
          message: 'This booking was paid, and refunds are not available online yet; cancel it at the reception.',
        })
        expect(await f.statusOf(desk.bookingId)).toBe('confirmed_paid')
      }
    })

    it('staff on cash: accepted at once, the drawer out, rounded as it was taken, and everything nets to zero (P13)', async () => {
      const before = {
        cash: await f.accountSum('cash'),
        rounding: await f.accountSum('cash_rounding'),
        revenue: await f.accountSum('revenue'),
      }
      const fixture = await f.booking(15050)
      const paymentId = await f.pay(fixture, 'cash', 15050, 20000)
      expect((await f.accountSum('cash')) - before.cash).toBe(15100)
      expect(await f.panel(fixture.bookingId)).toEqual(
        expect.objectContaining({
          actions: expect.objectContaining({
            cancel: expect.objectContaining({
              refundMinor: 15050,
              refundSplit: {
                gatewayMinor: 0,
                cashMinor: 15050,
                terminalMinor: 0,
                voucherMinor: 0,
                creditMinor: 0,
                importedMinor: 0,
              },
            }),
          }),
        }),
      )
      expect((await f.act(fixture, 'cancel', { refund: ORIGINAL })).status).toBe(200)
      const [refund] = await f.refundsOf({ paymentId })
      expect(refund).toEqual(
        expect.objectContaining({ amountMinor: 15050, roundingMinor: 50, tender: 'cash', status: 'accepted' }),
      )
      expect(await creditNotesOf([refund?.id ?? ''])).toEqual([expect.objectContaining({ totalMinor: 15100 })])
      expect({
        cash: (await f.accountSum('cash')) - before.cash,
        rounding: (await f.accountSum('cash_rounding')) - before.rounding,
        revenue: (await f.accountSum('revenue')) - before.revenue,
        order: await f.orderBalance(fixture.orderId),
        all: await f.ledgerSum(),
      }).toEqual({ cash: 0, rounding: 0, revenue: 0, order: 0, all: 0 })
    })

    it('staff on the terminal: accepted at once, recorded, no rounding', async () => {
      const fixture = await f.booking(15050)
      const before = await f.accountSum('card_terminal')
      await f.pay(fixture, 'card_terminal', 15050)
      expect((await f.act(fixture, 'cancel', { refund: ORIGINAL })).status).toBe(200)
      expect(await f.refundsOf({ bookingId: fixture.bookingId })).toEqual([
        expect.objectContaining({ tender: 'card_terminal', status: 'accepted', roundingMinor: 0, amountMinor: 15050 }),
      ])
      expect((await f.accountSum('card_terminal')) - before).toBe(0)
    })

    it('walks newest first and writes one refund per payment, across tenders', async () => {
      const fixture = await f.booking(30000)
      const older = await f.pay(fixture, 'cash', 10000)
      await new Promise((resolve) => setTimeout(resolve, 5))
      const newer = await f.pay(fixture, 'card_terminal', 20000)
      await withFee(5000, async () => {
        const { refundSplit } = (await f.panel(fixture.bookingId)).actions.cancel
        expect(refundSplit).toEqual({
          gatewayMinor: 0,
          cashMinor: 5000,
          terminalMinor: 20000,
          voucherMinor: 0,
          creditMinor: 0,
          importedMinor: 0,
        })
        const res = await f.act(fixture, 'cancel', { refund: ORIGINAL, expectedFeeMinor: 5000 })
        expect(res.status).toBe(200)
      })
      const rows = await f.refundsOf({ bookingId: fixture.bookingId })
      expect(rows.map((r) => [r.paymentId, r.tender, r.amountMinor])).toEqual([
        [newer, 'card_terminal', 20000],
        [older, 'cash', 5000],
      ])
      expect(await f.orderBalance(fixture.orderId)).toBe(0)
    })
  })

  describe('the desk rules', () => {
    it('a refund above 0 needs the permission, then its reason; `other` needs a note; a system code is refused', async () => {
      const fixture = await f.booking(30000)
      await f.pay(fixture, 'cash', 30000)
      const reception = await f.act(fixture, 'cancel', { refund: CREDIT }, 'test-reception')
      expect({ status: reception.status, body: reception.body }).toEqual({
        status: 403,
        body: { statusCode: 403, code: 'FORBIDDEN', message: 'A refund needs the Refund permission.' },
      })
      const missing = await f.act(fixture, 'cancel', {})
      expect({ status: missing.status, body: missing.body }).toEqual({
        status: 400,
        body: { statusCode: 400, code: 'REFUND_REASON_REQUIRED', message: 'Say where the refund goes and why.' },
      })
      const noNote = await f.act(fixture, 'cancel', { refund: { target: 'credit', reason: 'other' } })
      expect(noNote.status).toBe(400)
      expect(noNote.body.code).toBe('VALIDATION_FAILED')
      const system = await f.act(fixture, 'cancel', { refund: { target: 'credit', reason: 'customer_cancelled' } })
      expect(system.status).toBe(400)
      const extra = await f.act(fixture, 'cancel', { refund: { ...CREDIT, amountMinor: 1 } })
      expect(extra.status).toBe(400)
      expect(await f.statusOf(fixture.bookingId)).toBe('confirmed_paid')
      expect(await f.refundsOf({ bookingId: fixture.bookingId })).toEqual([])
    })

    it('a no-show of a completed paid booking keeps the fee and refunds the rest', async () => {
      const profile = await newProfile('Dohrál')
      const fixture = await f.booking(30000, profile)
      await f.pay(fixture, 'cash', 30000)
      const startsAt = await f.onJih(async (tx) => {
        const row = await tx.booking.update({
          where: { id: fixture.bookingId },
          data: { status: 'completed' },
          select: { startsAt: true },
        })
        const { id } = await tx.cancellationPolicy.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null } })
        await tx.cancellationTier.updateMany({
          where: { policyId: id, noShow: true },
          data: { feeKind: 'fixed', feeValue: 10000 },
        })
        const tiers = await tx.cancellationTier.count({ where: { policyId: id, noShow: true } })
        if (tiers === 0)
          await tx.cancellationTier.create({
            data: { centreId: JIH, policyId: id, feeKind: 'fixed', feeValue: 10000, noShow: true },
          })
        return row.startsAt
      })
      freezeDate(new Date(startsAt.getTime() + 7_200_000).toISOString())
      try {
        const res = await f.act(fixture, 'no-show', { expectedFeeMinor: 10000, refund: CREDIT })
        expect({ status: res.status, booked: res.body.status }).toEqual({ status: 200, booked: 'no_show' })
      } finally {
        jest.useRealTimers()
        await f.onJih(async (tx) => {
          const { id } = await tx.cancellationPolicy.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null } })
          await tx.cancellationTier.updateMany({
            where: { policyId: id, noShow: true },
            data: { feeKind: 'percent', feeValue: 0 },
          })
        })
      }
      expect(await f.creditOf(profile)).toBe(20000)
      expect(await f.orderBalance(fixture.orderId)).toBe(0)
      expect(await f.refundsOf({ bookingId: fixture.bookingId })).toEqual([
        expect.objectContaining({ amountMinor: 20000, status: 'accepted' }),
      ])
    })

    it("a sibling court's money stays where it is", async () => {
      const profile = await newProfile('Dva kurty')
      const first = await f.booking(10000, profile)
      const second = await f.sibling(first, 20000)
      await f.pay(first, 'cash', 10000)
      await f.pay(second, 'cash', 20000)
      expect((await f.act(first, 'cancel', { refund: CREDIT })).status).toBe(200)
      expect(await f.creditOf(profile)).toBe(10000)
      expect(await f.statusOf(second.bookingId)).toBe('confirmed_paid')
      expect(await f.panel(second.bookingId)).toEqual(
        expect.objectContaining({
          payment: expect.objectContaining({ state: 'paid', settledMinor: 20000, outstandingMinor: 0 }),
        }),
      )
      expect(await f.refundsOf({ bookingId: second.bookingId })).toEqual([])
      expect(await f.orderBalance(first.orderId)).toBe(0)
    })

    it("a benefit card's money, which no payment backs and the centre never held, is refused", async () => {
      {
        const fixture = await f.booking(25000)
        await f.onJih(async (tx) => {
          const provider = await tx.benefitProvider.findFirst({ where: { centreId: JIH } })
          const counter =
            provider !== null
              ? { kind: 'benefit_provider' as const, providerId: provider.id }
              : { kind: 'system' as const, system: 'migration_equity' as const }
          await postLedger(tx, {
            kind: 'benefit_settlement',
            actor: { kind: 'system', staffId: null },
            occurredAt: new Date(),
            entries: [
              { account: counter, amountMinor: 25000 },
              {
                account: { kind: 'order', orderId: fixture.orderId },
                amountMinor: -25000,
                orderDuePartId: fixture.duePartId,
                bookingId: fixture.bookingId,
              },
            ],
          })
          await tx.booking.update({ where: { id: fixture.bookingId }, data: { status: 'confirmed_paid' } })
        })
        const res = await f.act(fixture, 'cancel', { refund: CREDIT })
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: 'REFUND_UNAVAILABLE' })
        expect(await f.refundsOf({ bookingId: fixture.bookingId })).toEqual([])
      }
    })

    it('a centre with no company row writes no refund it could not document', async () => {
      const fixture = await f.booking(25000)
      await f.pay(fixture, 'cash', 25000)
      const company = await f.onJih(async (tx) => {
        const row = await tx.centreCompany.findUniqueOrThrow({ where: { centreId: JIH } })
        await tx.centreCompany.delete({ where: { centreId: JIH } })
        return row
      })
      try {
        const res = await f.act(fixture, 'cancel', { refund: CREDIT })
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: 'REFUND_UNAVAILABLE' })
      } finally {
        await f.onJih((tx) => tx.centreCompany.create({ data: company }))
      }
    })
  })

  describe('after a merge (Review Focus 5)', () => {
    it('the merge moves positive credit, and a refund on an older order lands on the survivor', async () => {
      const survivor = await newProfile('Přežil')
      const duplicate = await newProfile('Duplicita')
      const refunded = await f.booking(11000, duplicate)
      const later = await f.booking(13000, duplicate)
      await f.pay(refunded, 'cash', 11000)
      await f.pay(later, 'cash', 13000)
      expect((await f.act(refunded, 'cancel', { refund: CREDIT })).status).toBe(200)
      expect(await f.creditOf(duplicate)).toBe(11000)

      const url = centreUrl('jih', `/customers/${survivor}/merge`)
      const preview = await request(f.app.getHttpServer())
        .get(centreUrl('jih', `/customers/${survivor}/merge-preview?duplicateId=${duplicate}`))
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(preview.body.moves.creditMinor).toBe(11000)
      await request(f.app.getHttpServer())
        .post(url)
        .set(getAuthHeader('test-reception'))
        .send({ duplicateId: duplicate })
        .expect(200)
      expect({ duplicate: await f.creditOf(duplicate), survivor: await f.creditOf(survivor) }).toEqual({
        duplicate: 0,
        survivor: 11000,
      })

      expect((await f.act(later, 'cancel', { refund: CREDIT })).status).toBe(200)
      expect({ duplicate: await f.creditOf(duplicate), survivor: await f.creditOf(survivor) }).toEqual({
        duplicate: 0,
        survivor: 24000,
      })
      expect(await f.ledgerSum()).toBe(0)
    })

    it('even an order that stayed on the merged profile refunds to the survivor', async () => {
      const survivor = await newProfile('Přežil dva')
      const duplicate = await newProfile('Duplicita dva')
      const fixture = await f.booking(9000, duplicate)
      await f.pay(fixture, 'cash', 9000)
      await f.onJih((tx) =>
        tx.customerProfile.update({
          where: { id: duplicate },
          data: { mergedIntoId: survivor, mergedAt: new Date() },
        }),
      )
      expect((await f.act(fixture, 'cancel', { refund: CREDIT })).status).toBe(200)
      expect({ duplicate: await f.creditOf(duplicate), survivor: await f.creditOf(survivor) }).toEqual({
        duplicate: 0,
        survivor: 9000,
      })
    })
  })
})
