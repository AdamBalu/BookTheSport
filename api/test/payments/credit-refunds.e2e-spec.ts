import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { PAYMENT_REFUNDS_PATH, PAYMENTS_PATH } from '../../src/payments/config'
import { postLedger } from '../../src/sales/ledger/posting'
import { deskProfile } from '../customer-desk/card-fixtures'
import { anonymiseProfile } from '../utils/anonymised.utils'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { JIH, RefundFixture, RefundFixtures, refundFixtures } from './refund-fixtures'

const TO_CREDIT = { target: 'credit', reason: 'closure' }
const ORIGINAL = { target: 'original_method', reason: 'customer_request' }
const CORRECTION = { target: 'original_method', reason: 'recording_error' }

const topUpsUrl = (customerId: string) => centreUrl('jih', `/reception/customers/${customerId}/credit/top-ups`)
const payoutsUrl = (customerId: string, slug: 'jih' | 'sever' = 'jih') =>
  centreUrl(slug, `/reception/customers/${customerId}/credit/payouts`)
const refundsUrl = (paymentId: string) => centreUrl('jih', `/${PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFUNDS_PATH}`)

/**
 * Credit design §2.7, §5 (worked examples C and F), Review Focus 1, 5 and 6: credit money returns to credit, never to a
 * tender; a top-up is undone, not written down; a payout hands back what is available.
 */
describe('Refunds of credit money and the payout', () => {
  let f: RefundFixtures

  const newProfile = (lastName = 'Kredit') =>
    f.onJih((tx) => deskProfile(tx, { firstName: 'QE', lastName, phoneE164: null }))
  const plantCredit = (profileId: string, amountMinor: number) =>
    f.onJih((tx) =>
      postLedger(tx, {
        kind: 'opening_balance',
        actor: { kind: 'import', staffId: null },
        occurredAt: new Date(),
        entries: [
          { account: { kind: 'system', system: 'migration_equity' }, amountMinor },
          { account: { kind: 'customer_credit', profileId }, amountMinor: 0 - amountMinor },
        ],
      }),
    )
  const withCredit = async (amountMinor: number, lastName?: string) => {
    const profile = await newProfile(lastName)
    await plantCredit(profile, amountMinor)
    return profile
  }
  /** A gateway payment in flight (credit design §2.4): nothing posted, a column reserves. */
  const plantReservation = (profileId: string, creditReservedMinor: number) =>
    f.onJih(async (tx) => {
      const account = await tx.paymentGatewayAccount.create({
        data: {
          centreId: JIH,
          provider: 'comgate',
          merchantId: `merchant-${randomUUID()}`,
          secretCiphertext: Buffer.from('not-a-secret'),
          keyRef: 'credit-refunds-key',
          archivedAt: new Date(),
        },
      })
      await tx.payment.create({
        data: {
          centreId: JIH,
          customerProfileId: profileId,
          gatewayAccountId: account.id,
          provider: 'comgate',
          tender: 'gateway',
          status: 'pending',
          amountMinor: 100,
          currency: 'CZK',
          creditReservedMinor,
        },
      })
    })
  const setPolicyTarget = (refundTarget: 'credit' | 'original_method') =>
    f.onJih((tx) =>
      tx.cancellationPolicy.updateMany({ where: { centreId: JIH, archivedAt: null }, data: { refundTarget } }),
    )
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
  const customerCancellation = async (bookingId: string) =>
    (
      await request(f.app.getHttpServer())
        .get(centreUrl('jih', `/me/bookings/${bookingId}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
    ).body.cancellation as { allowed: boolean; reason: string | null; refundMinor: number }
  const refund = (paymentId: string, body: object, clientRequestId: string = randomUUID()) =>
    request(f.app.getHttpServer())
      .post(refundsUrl(paymentId))
      .set(getAuthHeader('test-reception-refund'))
      .send({ clientRequestId, ...body })
  const topUp = async (customerId: string, amountMinor: number, tender = 'cash') => {
    const res = await request(f.app.getHttpServer())
      .post(topUpsUrl(customerId))
      .set(getAuthHeader('test-reception'))
      .send({ clientRequestId: randomUUID(), amountMinor, tender })
      .expect(201)
    const { id, parts } = res.body.payment as { id: string; parts: { orderId: string }[] }
    return { paymentId: id, orderId: parts[0]?.orderId ?? '' }
  }
  const payoutBody = (expectedMinor: number, tender = 'cash') => ({
    clientRequestId: randomUUID(),
    expectedMinor,
    tender,
  })
  const payout = (
    customerId: string,
    body: object,
    identity: 'test-reception-refund' | 'test-reception' = 'test-reception-refund',
  ) => request(f.app.getHttpServer()).post(payoutsUrl(customerId)).set(getAuthHeader(identity)).send(body)
  const setPayoutAllowed = (creditPayoutAllowed: boolean) =>
    f.onJih((tx) => tx.centreSettings.update({ where: { centreId: JIH }, data: { creditPayoutAllowed } }))
  const creditNotesOfOrder = (orderId: string) =>
    f.onJih((tx) => tx.billingDocument.findMany({ where: { centreId: JIH, orderId, kind: 'credit_note' } }))
  const mergeInto = (duplicate: string, survivor: string) =>
    request(f.app.getHttpServer())
      .post(centreUrl('jih', `/customers/${survivor}/merge`))
      .set(getAuthHeader('test-reception'))
      .send({ duplicateId: duplicate })
      .expect(200)

  /** A booking in the centre's open hours: outside them a cancellation is free of fee (RES-7). */
  const bookingInOpenHours = async (totalMinor: number, profile: string): Promise<RefundFixture> => {
    const fixture = await f.booking(totalMinor, profile)
    const { startsAt } = await f.onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id: fixture.bookingId } }))
    return startsAt.getUTCHours() < 8 ? bookingInOpenHours(totalMinor, profile) : fixture
  }

  /** Example B's booking: 300 Kč from credit, then 100 Kč by card, so credit is the older money. */
  const paidByCreditAndCard = async (profile: string): Promise<RefundFixture> => {
    const fixture = await bookingInOpenHours(40000, profile)
    await f.pay(fixture, 'credit', 30000)
    await new Promise((resolve) => setTimeout(resolve, 5))
    await f.payByGateway(fixture, 10000)
    return fixture
  }

  beforeAll(async () => {
    f = await refundFixtures()
    await f.onJih((tx) =>
      tx.centreSettings.update({ where: { centreId: JIH }, data: { creditTopUpPresetsMinor: [50000, 100000] } }),
    )
  })

  afterEach(async () => {
    jest.useRealTimers()
    await setPolicyTarget('credit')
    await setPayoutAllowed(false)
  })

  afterAll(async () => {
    await f.app.close()
  })

  describe('worked example C: 300 Kč of credit and 100 Kč by card, cancelled with a 100 Kč fee', () => {
    it('to credit: everything refunded lands on the balance, the order nets 0 and revenue keeps the fee', async () => {
      const profile = await withCredit(30000, 'C na kredit')
      const fixture = await paidByCreditAndCard(profile)
      const revenue = await f.accountSum('revenue')
      expect(await f.creditOf(profile)).toBe(0)

      const res = await withFee(10000, () => f.act(fixture, 'cancel', { refund: TO_CREDIT, expectedFeeMinor: 10000 }))

      expect(res.status).toBe(200)
      expect(await f.creditOf(profile)).toBe(30000)
      expect(await f.orderBalance(fixture.orderId)).toBe(0)
      expect((await f.accountSum('revenue')) - revenue).toBe(30000)
      expect(
        (await f.refundsOf({ bookingId: fixture.bookingId })).map((row) => [row.target, row.tender, row.status]),
      ).toEqual([
        ['credit', null, 'accepted'],
        ['credit', null, 'accepted'],
      ])
      expect(await f.ledgerSum()).toBe(0)
    })

    it('to the original method: 100 Kč goes to the card, 200 Kč back to credit, none of it to a tender', async () => {
      const profile = await withCredit(30000, 'C na metodu')
      const fixture = await paidByCreditAndCard(profile)
      const clearing = await f.accountSum('gateway_clearing')

      const res = await withFee(10000, () => f.act(fixture, 'cancel', { refund: ORIGINAL, expectedFeeMinor: 10000 }))

      expect(res.status).toBe(200)
      expect(await f.creditOf(profile)).toBe(20000)
      expect(await f.orderBalance(fixture.orderId)).toBe(0)
      expect((await f.accountSum('gateway_clearing')) - clearing).toBe(-10000)
      const rows = await f.refundsOf({ bookingId: fixture.bookingId })
      expect(rows.map((row) => [row.amountMinor, row.target, row.tender, row.status]).sort()).toEqual([
        [10000, 'original_method', 'gateway', 'pending'],
        [20000, 'credit', null, 'accepted'],
      ])
      expect(rows.find((row) => row.tender === null)?.paymentId).toEqual(expect.any(String))
      expect(await f.ledgerSum()).toBe(0)
    })
  })

  describe('a customer cancels what credit paid', () => {
    const customer = PEOPLE_IDS.jihCustomer

    it('may under original_method, since no desk money is in it, and the credit returns', async () => {
      await setPolicyTarget('original_method')
      await plantCredit(customer, 20000)
      const before = await f.creditOf(customer)
      const fixture = await f.booking(20000)
      await f.pay(fixture, 'credit', 20000)
      expect(await customerCancellation(fixture.bookingId)).toEqual(
        expect.objectContaining({ allowed: true, reason: null, refundMinor: 20000 }),
      )
      await customerCancel(fixture.bookingId, 0).expect(200)
      expect(await f.creditOf(customer)).toBe(before)
      expect(await f.refundsOf({ bookingId: fixture.bookingId })).toEqual([
        expect.objectContaining({
          target: 'credit',
          tender: null,
          status: 'accepted',
          reason: 'customer_cancelled',
          staffId: null,
          actorKind: 'customer',
        }),
      ])
    })

    it('may under the credit policy, with credit and card in it', async () => {
      await plantCredit(customer, 30000)
      const before = await f.creditOf(customer)
      const fixture = await paidByCreditAndCard(customer)
      await customerCancel(fixture.bookingId, 0).expect(200)
      expect(await f.creditOf(customer)).toBe(before + 10000)
      expect((await f.refundsOf({ bookingId: fixture.bookingId })).map((row) => row.tender)).toEqual([null, null])
    })

    it('may not while cash is in it: the cash has to come back at the reception', async () => {
      await setPolicyTarget('original_method')
      await plantCredit(customer, 10000)
      const fixture = await f.booking(30000)
      await f.pay(fixture, 'credit', 10000)
      await f.pay(fixture, 'cash', 20000)
      expect(await customerCancellation(fixture.bookingId)).toEqual(
        expect.objectContaining({ allowed: false, reason: 'refund_unavailable' }),
      )
      await customerCancel(fixture.bookingId, 0).expect(409)
      expect(await f.refundsOf({ bookingId: fixture.bookingId })).toEqual([])
    })
  })

  describe('the desk on a booking paid with credit', () => {
    it('a no-show returns what its fee leaves to credit, even asked for the original method', async () => {
      const profile = await withCredit(30000, 'Nedostavil')
      const fixture = await f.booking(30000, profile)
      await f.pay(fixture, 'credit', 30000)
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
        return row.startsAt
      })
      freezeDate(new Date(startsAt.getTime() + 7_200_000).toISOString())
      try {
        const res = await f.act(fixture, 'no-show', { expectedFeeMinor: 10000, refund: ORIGINAL })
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
        expect.objectContaining({ amountMinor: 20000, target: 'credit', tender: null, status: 'accepted' }),
      ])
    })

    it('an anonymised profile has no balance to return to: refused, whatever was asked', async () => {
      const profile = await withCredit(10000, 'Bez profilu')
      const fixture = await f.booking(10000, profile)
      await f.pay(fixture, 'credit', 10000)
      await f.onJih((tx) => anonymiseProfile(tx, profile, new Date()))
      const res = await f.act(fixture, 'cancel', { refund: ORIGINAL })
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: 'REFUND_UNAVAILABLE' })
      expect(await f.refundsOf({ bookingId: fixture.bookingId })).toEqual([])
    })
  })

  describe('after a merge (Review Focus 6)', () => {
    it('a credit-paid booking refunds to the survivor, and so does a booking still on the merged profile', async () => {
      const survivor = await newProfile('Přežil')
      const duplicate = await withCredit(20000, 'Duplicita')
      const fixture = await f.booking(20000, duplicate)
      await f.pay(fixture, 'credit', 20000)
      await mergeInto(duplicate, survivor)
      const res = await f.act(fixture, 'cancel', { refund: ORIGINAL })
      expect(res.status).toBe(200)
      expect({ duplicate: await f.creditOf(duplicate), survivor: await f.creditOf(survivor) }).toEqual({
        duplicate: 0,
        survivor: 20000,
      })
    })

    it('a top-up refunded after a merge takes the credit from the survivor', async () => {
      const survivor = await newProfile('Přežil dva')
      const duplicate = await newProfile('Duplicita dva')
      const { paymentId, orderId } = await topUp(duplicate, 50000)
      await mergeInto(duplicate, survivor)
      expect(await f.creditOf(survivor)).toBe(50000)
      await refund(paymentId, { ...CORRECTION, amountMinor: 50000 }).expect(201)
      expect({ duplicate: await f.creditOf(duplicate), survivor: await f.creditOf(survivor) }).toEqual({
        duplicate: 0,
        survivor: 0,
      })
      expect(await f.orderBalance(orderId)).toBe(0)
    })
  })

  describe('money the old system took (data-migration design §7.4)', () => {
    const importedOn = (fixture: RefundFixture, amountMinor: number) =>
      f.onJih(async (tx) => {
        await postLedger(tx, {
          kind: 'imported_settlement',
          actor: { kind: 'import', staffId: null },
          occurredAt: new Date('2026-01-01T10:00:00Z'),
          entries: [
            { account: { kind: 'system', system: 'migration_equity' }, amountMinor },
            {
              account: { kind: 'order', orderId: fixture.orderId },
              amountMinor: 0 - amountMinor,
              orderDuePartId: fixture.duePartId,
              bookingId: fixture.bookingId,
            },
          ],
        })
        await tx.booking.update({ where: { id: fixture.bookingId }, data: { status: 'confirmed_paid' } })
      })

    it('refunds to credit whatever the target, accepted at once, with no payment behind it', async () => {
      const profile = await newProfile('Import')
      const fixture = await f.booking(25000, profile)
      await importedOn(fixture, 25000)
      const res = await f.act(fixture, 'cancel', { refund: ORIGINAL })
      expect(res.status).toBe(200)
      expect(await f.creditOf(profile)).toBe(25000)
      expect(await f.orderBalance(fixture.orderId)).toBe(0)
      const [row, ...others] = await f.refundsOf({ bookingId: fixture.bookingId })
      expect(others).toEqual([])
      expect(row).toMatchObject({ paymentId: null, target: 'credit', tender: null, status: 'accepted' })
      const notes = await creditNotesOfOrder(fixture.orderId)
      expect(notes).toEqual([expect.objectContaining({ refundId: row?.id, paymentId: null, totalMinor: 25000 })])
    })

    it('a booking paid partly imported and partly at the desk refunds each its own way, newest first', async () => {
      const profile = await newProfile('Import a hotovost')
      const fixture = await f.booking(30000, profile)
      await importedOn(fixture, 10000)
      await f.pay(fixture, 'card_terminal', 20000)
      const res = await f.act(fixture, 'cancel', { refund: ORIGINAL })
      expect(res.status).toBe(200)
      expect(await f.creditOf(profile)).toBe(10000)
      const rows = await f.refundsOf({ bookingId: fixture.bookingId })
      expect(rows.map((row) => [row.tender, row.amountMinor, row.paymentId === null])).toEqual(
        expect.arrayContaining([
          ['card_terminal', 20000, false],
          [null, 10000, true],
        ]),
      )
      expect(rows).toHaveLength(2)
    })

    it('is taken once: what a refund took is no longer there to refund', async () => {
      const profile = await newProfile('Import dvakrát')
      const fixture = await bookingInOpenHours(30000, profile)
      await importedOn(fixture, 30000)
      const res = await withFee(10000, () => f.act(fixture, 'cancel', { refund: TO_CREDIT, expectedFeeMinor: 10000 }))
      expect(res.status).toBe(200)
      expect(await f.creditOf(profile)).toBe(20000)
      expect(await f.orderBalance(fixture.orderId)).toBe(0)
    })
  })

  describe('[POST] /payments/:paymentId/refunds on credit money', () => {
    it.each([['original_method'], ['credit']])(
      'a credit payment goes to credit with target %s, and reopens what is owed',
      async (target) => {
        const profile = await withCredit(20000)
        const fixture = await f.booking(20000, profile)
        const paymentId = await f.pay(fixture, 'credit', 20000)
        const drawer = await f.accountSum('cash')

        const res = await refund(paymentId, { target, reason: 'recording_error', amountMinor: 5000 }).expect(201)

        expect(res.body).toEqual([
          expect.objectContaining({ amountMinor: 5000, target: 'credit', tender: null, status: 'accepted', paymentId }),
        ])
        expect(await f.creditOf(profile)).toBe(5000)
        expect(await f.accountSum('cash')).toBe(drawer)
        expect((await f.panel(fixture.bookingId)).payment).toEqual({
          state: 'partly_paid',
          settledMinor: 15000,
          outstandingMinor: 5000,
        })
      },
    )

    it('audit values say a note exists and never hold it', async () => {
      const profile = await withCredit(10000)
      const fixture = await f.booking(10000, profile)
      const paymentId = await f.pay(fixture, 'credit', 10000)
      const note = 'Jana chtěla vrátit kredit, má nemocné dítě.'
      const res = await refund(paymentId, { target: 'credit', reason: 'other', note, amountMinor: 1000 }).expect(201)
      const entry = await f.onJih((tx) =>
        tx.auditLogEntry.findFirstOrThrow({
          where: { centreId: JIH, entityType: 'Refund', entityId: res.body[0].id },
        }),
      )
      expect(entry.newValues).toMatchObject({ hasNote: true, target: 'credit', tender: null })
      expect(JSON.stringify(entry.newValues)).not.toContain('nemocné')
    })

    describe('of a top-up', () => {
      it('whole, by cash: balance 0, order 0, the drawer gives it back, and one credit note', async () => {
        const profile = await newProfile()
        const drawer = await f.accountSum('cash')
        const { paymentId, orderId } = await topUp(profile, 100000)

        const res = await refund(paymentId, { ...CORRECTION, amountMinor: 100000 }).expect(201)

        expect(res.body).toEqual([
          expect.objectContaining({
            amountMinor: 100000,
            target: 'original_method',
            tender: 'cash',
            status: 'accepted',
            paymentId,
          }),
        ])
        expect(await f.creditOf(profile)).toBe(0)
        expect(await f.orderBalance(orderId)).toBe(0)
        expect(await f.accountSum('cash')).toBe(drawer)
        expect(await f.ledgerSum()).toBe(0)
        expect(await creditNotesOfOrder(orderId)).toEqual([
          expect.objectContaining({ totalMinor: 100000, paymentId, vatBreakdown: [] }),
        ])
        const kinds = await f.onJih((tx) =>
          tx.ledgerTransaction.findMany({
            where: { entries: { some: { account: { orderId } } } },
            select: { kind: true },
            orderBy: { id: 'asc' },
          }),
        )
        expect(kinds.map((row) => row.kind).sort()).toEqual(['credit_top_up', 'credit_top_up', 'payment', 'refund'])
      })

      it('on the terminal: the terminal gives it back', async () => {
        const profile = await newProfile()
        const terminal = await f.accountSum('card_terminal')
        const { paymentId } = await topUp(profile, 50000, 'card_terminal')
        await refund(paymentId, { ...CORRECTION, amountMinor: 50000 }).expect(201)
        expect(await f.accountSum('card_terminal')).toBe(terminal)
        expect(await f.creditOf(profile)).toBe(0)
      })

      it('spent in part: 409 with the figure, nothing written; what remains goes back', async () => {
        const profile = await newProfile()
        const { paymentId, orderId } = await topUp(profile, 100000)
        const fixture = await f.booking(30000, profile)
        await f.pay(fixture, 'credit', 30000)

        const refused = await refund(paymentId, { ...CORRECTION, amountMinor: 100000 }).expect(409)
        expect(refused.body).toMatchObject({ code: 'CREDIT_INSUFFICIENT', details: ['70000'] })
        expect(await f.refundsOf({ paymentId })).toEqual([])
        expect(await f.creditOf(profile)).toBe(70000)

        await refund(paymentId, { ...CORRECTION, amountMinor: 70000 }).expect(201)
        expect(await f.creditOf(profile)).toBe(0)
        expect(await f.orderBalance(orderId)).toBe(0)
      })

      it('a live payment reserves part of it: that part is not available (Review Focus 1)', async () => {
        const profile = await newProfile()
        const { paymentId } = await topUp(profile, 100000)
        await plantReservation(profile, 40000)
        const refused = await refund(paymentId, { ...CORRECTION, amountMinor: 70000 }).expect(409)
        expect(refused.body).toMatchObject({ code: 'CREDIT_INSUFFICIENT', details: ['60000'] })
        await refund(paymentId, { ...CORRECTION, amountMinor: 60000 }).expect(201)
        expect(await f.creditOf(profile)).toBe(40000)
      })

      it('above what is refundable is REFUND_TOO_LARGE, and a repeat answers the first time', async () => {
        const profile = await newProfile()
        const { paymentId } = await topUp(profile, 50000)
        await plantCredit(profile, 50000)
        const tooMuch = await refund(paymentId, { ...CORRECTION, amountMinor: 50100 }).expect(409)
        expect(tooMuch.body).toMatchObject({ code: 'REFUND_TOO_LARGE', details: ['50000'] })
        const id = randomUUID()
        const first = await refund(paymentId, { ...CORRECTION, amountMinor: 10000 }, id).expect(201)
        const again = await refund(paymentId, { ...CORRECTION, amountMinor: 10000 }, id).expect(201)
        expect(again.body).toEqual(first.body)
        expect(await f.creditOf(profile)).toBe(90000)
      })

      it('target credit is 400: it would be no refund at all', async () => {
        const profile = await newProfile()
        const { paymentId } = await topUp(profile, 50000)
        const res = await refund(paymentId, { target: 'credit', reason: 'recording_error', amountMinor: 50000 })
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 400, code: 'REFUND_UNAVAILABLE' })
        expect(await f.creditOf(profile)).toBe(50000)
        expect(await f.refundsOf({ paymentId })).toEqual([])
      })

      it("an anonymised profile's top-up cannot be taken back", async () => {
        const profile = await newProfile()
        const { paymentId } = await topUp(profile, 50000)
        await f.onJih((tx) => anonymiseProfile(tx, profile, new Date()))
        const res = await refund(paymentId, { ...CORRECTION, amountMinor: 50000 })
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: 'REFUND_UNAVAILABLE' })
      })
    })
  })

  describe('[POST] /reception/customers/:customerId/credit/payouts', () => {
    it('is staff-only, needs the Refund permission, and sees nothing of another centre', async () => {
      const profile = await withCredit(10000)
      await setPayoutAllowed(true)
      await expectStaffProtected(f.app, 'post', payoutsUrl(profile), { minRole: StaffRoleEnum.RECEPTION })
      const reception = await payout(profile, payoutBody(10000), 'test-reception')
      expect({ status: reception.status, body: reception.body }).toEqual({
        status: 403,
        body: { statusCode: 403, code: 'FORBIDDEN', message: 'A refund needs the Refund permission.' },
      })
      await expectForeignCentre404(f.app, 'post', payoutsUrl(profile, 'sever'), payoutBody(10000))
      const foreign = await request(f.app.getHttpServer())
        .post(payoutsUrl(profile, 'sever'))
        .set(getAuthHeader('test-sever-admin'))
        .send(payoutBody(10000))
      expect(foreign.status).toBe(404)
      expect(await f.creditOf(profile)).toBe(10000)
    })

    it('refuses cash that rounds to nothing, and the balance stays; the terminal pays it', async () => {
      const profile = await withCredit(49)
      await setPayoutAllowed(true)

      const refused = await payout(profile, payoutBody(49, 'cash')).expect(400)
      expect(refused.body).toMatchObject({ code: 'PAYMENT_AMOUNT_MISMATCH' })
      expect(await f.creditOf(profile)).toBe(49)

      await payout(profile, payoutBody(49, 'card_terminal')).expect(201)
      expect(await f.creditOf(profile)).toBe(0)
    })

    it('whitelists its body: no gateway tender, no amount of a client’s own, a whole positive figure', async () => {
      const profile = await withCredit(10000)
      await setPayoutAllowed(true)
      for (const body of [
        payoutBody(10000, 'gateway'),
        payoutBody(10000, 'credit'),
        payoutBody(0),
        payoutBody(100.5),
        { ...payoutBody(10000), amountMinor: 10000 },
        { expectedMinor: 10000, tender: 'cash' },
      ])
        await payout(profile, body).expect(400)
      expect(await f.creditOf(profile)).toBe(10000)
    })

    it('reads in "Vrácení" with its credit note, and no other row has a document', async () => {
      const profile = await withCredit(10000)
      await setPayoutAllowed(true)
      const { body } = await payout(profile, payoutBody(10000)).expect(201)
      const { id } = body as { id: string }

      const list = await request(f.app.getHttpServer())
        .get(centreUrl('jih', '/refunds'))
        .query({ section: 'other', pageSize: 50 })
        .set(getAuthHeader('test-reception-refund'))
        .expect(200)

      const rows = (list.body as { data: { id: string; reason: string; document: { kind: string } | null }[] }).data
      const row = rows.find((candidate) => candidate.id === id)
      expect(row?.reason).toBe('credit_payout')
      expect(row?.document?.kind).toBe('credit_note')
      expect(rows.filter((other) => other.reason !== 'credit_payout').every((other) => other.document === null)).toBe(
        true,
      )
    })

    it('with the setting off: 409 CREDIT_PAYOUT_OFF, nothing moves', async () => {
      const profile = await withCredit(10000)
      const res = await payout(profile, payoutBody(10000)).expect(409)
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'CREDIT_PAYOUT_OFF',
        message: 'This centre pays out no credit.',
      })
      expect(await f.creditOf(profile)).toBe(10000)
    })

    it.each([
      ['rounds up', 63050, 63100],
      ['rounds down', 63049, 63000],
      ['whole crowns stay', 63000, 63000],
    ])('the read says what the drawer hands over: %s', async (_case, availableMinor, cashMinor) => {
      const profile = await withCredit(availableMinor)
      await setPayoutAllowed(true)
      const read = await request(f.app.getHttpServer())
        .get(centreUrl('jih', `/customers/${profile}/credit`))
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(read.body).toMatchObject({ availableMinor, payoutCashMinor: cashMinor })
      const drawer = await f.accountSum('cash')

      await payout(profile, payoutBody(availableMinor)).expect(201)

      expect(drawer - (await f.accountSum('cash'))).toBe(read.body.payoutCashMinor)
    })

    it('worked example F: 630,50 Kč in cash, balance 0, order P 0, the drawer gives 631 Kč', async () => {
      const profile = await withCredit(63050)
      await setPayoutAllowed(true)
      const drawer = await f.accountSum('cash')
      const rounding = await f.accountSum('cash_rounding')

      const res = await payout(profile, payoutBody(63050)).expect(201)

      expect(res.headers['cache-control']).toContain('no-store')
      expect(res.body).toEqual({
        id: expect.any(String),
        paymentId: null,
        amountMinor: 63050,
        target: 'original_method',
        tender: 'cash',
        status: 'accepted',
        reason: 'credit_payout',
        hasNote: false,
        at: expect.any(String),
        staffName: expect.any(String),
      })
      expect(await f.creditOf(profile)).toBe(0)
      expect((await f.accountSum('cash')) - drawer).toBe(-63100)
      expect((await f.accountSum('cash_rounding')) - rounding).toBe(50)
      expect(await f.ledgerSum()).toBe(0)

      const { row, lines, parts, kinds } = await f.onJih(async (tx) => {
        const found = await tx.refund.findUniqueOrThrow({ where: { id: res.body.id } })
        return {
          row: found,
          lines: await tx.orderLine.findMany({ where: { orderId: found.orderId } }),
          parts: await tx.orderDuePart.findMany({ where: { orderId: found.orderId } }),
          kinds: await tx.ledgerTransaction.findMany({
            where: { entries: { some: { account: { orderId: found.orderId } } } },
            select: { kind: true, actorKind: true },
            orderBy: { kind: 'asc' },
          }),
        }
      })
      expect(row).toMatchObject({ roundingMinor: 50, actorKind: 'staff', paymentId: null, bookingId: null, note: null })
      expect(lines).toEqual([
        expect.objectContaining({ kind: 'credit_payout', bookingId: null, amountMinor: 63050, vatRateBp: 0 }),
      ])
      expect(parts).toEqual([expect.objectContaining({ purpose: 'charge', amountMinor: 63050 })])
      expect(kinds.map((tx) => [tx.kind, tx.actorKind]).sort()).toEqual([
        ['credit_payout', 'staff'],
        ['refund', 'staff'],
      ])
      expect(await f.orderBalance(row.orderId)).toBe(0)

      const notes = await creditNotesOfOrder(row.orderId)
      expect(notes).toHaveLength(1)
      expect(notes[0]).toMatchObject({
        refundId: row.id,
        paymentId: null,
        originalDocumentId: null,
        totalMinor: 63100,
        vatBreakdown: [],
      })
      expect(notes[0]?.snapshot).toMatchObject({
        tender: 'cash',
        roundingMinor: 50,
        originalNumber: null,
        refund: { target: 'original_method', reason: 'credit_payout' },
        lines: [{ kind: 'credit_payout', amountMinor: 63050, bookingId: null, vatRateBp: 0 }],
        vatBreakdown: [],
      })

      const audit = await f.onJih((tx) =>
        tx.auditLogEntry.findFirstOrThrow({ where: { centreId: JIH, entityType: 'Refund', entityId: row.id } }),
      )
      expect(audit.newValues).toMatchObject({ amountMinor: 63050, reason: 'credit_payout', hasNote: false })
    })

    it('on the terminal: no rounding, the drawer stays', async () => {
      const profile = await withCredit(63050)
      await setPayoutAllowed(true)
      const drawer = await f.accountSum('cash')
      const terminal = await f.accountSum('card_terminal')
      const res = await payout(profile, payoutBody(63050, 'card_terminal')).expect(201)
      expect(res.body).toMatchObject({ tender: 'card_terminal', status: 'accepted' })
      expect((await f.accountSum('card_terminal')) - terminal).toBe(-63050)
      expect(await f.accountSum('cash')).toBe(drawer)
      expect(await f.creditOf(profile)).toBe(0)
    })

    it('a stale expectedMinor: 409 with the figure that holds, nothing written', async () => {
      const profile = await withCredit(10000)
      await setPayoutAllowed(true)
      const res = await payout(profile, payoutBody(9000)).expect(409)
      expect(res.body).toMatchObject({ code: 'CREDIT_CHANGED', details: ['10000'] })
      expect(await f.creditOf(profile)).toBe(10000)
      const empty = await newProfile()
      expect((await payout(empty, payoutBody(100)).expect(409)).body).toMatchObject({
        code: 'CREDIT_CHANGED',
        details: ['0'],
      })
    })

    it('a repeat answers the first time and pays nothing twice', async () => {
      const profile = await withCredit(10000)
      await setPayoutAllowed(true)
      const body = payoutBody(10000)
      const drawer = await f.accountSum('cash')
      const first = await payout(profile, body).expect(201)
      const again = await payout(profile, body).expect(201)
      expect(again.body).toEqual(first.body)
      expect((await f.accountSum('cash')) - drawer).toBe(-10000)
    })

    it('a live payment’s reservation is left out and stays on the balance (Review Focus 1)', async () => {
      const profile = await withCredit(10000)
      await plantReservation(profile, 3000)
      await setPayoutAllowed(true)
      expect((await payout(profile, payoutBody(10000)).expect(409)).body).toMatchObject({
        code: 'CREDIT_CHANGED',
        details: ['7000'],
      })
      await payout(profile, payoutBody(7000)).expect(201)
      expect(await f.creditOf(profile)).toBe(3000)
    })

    it('a merged duplicate answers with its survivor, an anonymised person is refused', async () => {
      await setPayoutAllowed(true)
      const survivor = await newProfile('Přežil tři')
      const duplicate = await withCredit(5000, 'Duplicita tři')
      await mergeInto(duplicate, survivor)
      expect((await payout(duplicate, payoutBody(5000)).expect(409)).body).toMatchObject({
        code: 'CUSTOMER_MERGED',
        details: [survivor],
      })
      const gone = await withCredit(5000, 'Bez profilu dva')
      await f.onJih((tx) => anonymiseProfile(tx, gone, new Date()))
      expect((await payout(gone, payoutBody(5000)).expect(409)).body).toMatchObject({ code: 'CUSTOMER_ANONYMISED' })
    })

    it('shows on the customer’s entries with its method and credit note', async () => {
      const profile = await withCredit(10000)
      await setPayoutAllowed(true)
      await payout(profile, payoutBody(10000)).expect(201)
      const entries = await request(f.app.getHttpServer())
        .get(centreUrl('jih', `/customers/${profile}/credit/entries`))
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(entries.body.data[0]).toMatchObject({
        kind: 'payout',
        amountMinor: -10000,
        method: 'cash',
        document: { kind: 'credit_note' },
      })
    })
  })
})
