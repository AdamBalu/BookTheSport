import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { TestUsername } from '../../prisma/seed/identities.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import {
  PAYMENT_REFUNDS_PATH,
  PAYMENTS_PATH,
  RECEPTION_PAYMENTS_PATH,
  REFUND_PREVIEW_PATH,
} from '../../src/payments/config'
import { deskProfile } from '../customer-desk/card-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { JIH, RefundFixtures, refundFixtures } from './refund-fixtures'

const refundsUrl = (paymentId: string) => centreUrl('jih', `/${PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFUNDS_PATH}`)
const NIL = '00000000-0000-4000-8000-000000000000'
const CORRECTION = { target: 'original_method', reason: 'recording_error' }

/** `POST /payments/:paymentId/refunds` (payments design §2.7, plan T2). */
describe('RefundsController', () => {
  let f: RefundFixtures

  const refund = (
    paymentId: string,
    body: Record<string, unknown>,
    identity: TestUsername = 'test-reception-refund',
    clientRequestId: string = randomUUID(),
  ) =>
    request(f.app.getHttpServer())
      .post(refundsUrl(paymentId))
      .set(getAuthHeader(identity))
      .send({ clientRequestId, ...body })
  const owedOf = async (bookingId: string) => (await f.panel(bookingId)).payment

  beforeAll(async () => {
    f = await refundFixtures()
  })

  afterAll(async () => {
    await f.app.close()
  })

  describe('security', () => {
    it('is staff-only, needs the Refund permission, and sees nothing of another centre', async () => {
      const fixture = await f.booking(10000)
      const paymentId = await f.pay(fixture, 'cash', 10000)
      await expectStaffProtected(f.app, 'post', refundsUrl(paymentId), { minRole: StaffRoleEnum.RECEPTION })
      const reception = await refund(paymentId, { ...CORRECTION, amountMinor: 1000 }, 'test-reception')
      expect({ status: reception.status, body: reception.body }).toEqual({
        status: 403,
        body: { statusCode: 403, code: 'FORBIDDEN', message: 'A refund needs the Refund permission.' },
      })
      expect(await f.refundsOf({ paymentId })).toEqual([])
      await expectForeignCentre404(
        f.app,
        'post',
        centreUrl('sever', `/${PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFUNDS_PATH}`),
        {
          clientRequestId: randomUUID(),
          ...CORRECTION,
          amountMinor: 1000,
        },
      )
      await refund(NIL, { ...CORRECTION, amountMinor: 1000 }).expect(404)
    })

    it('whitelists the body and refuses a system-only reason, `other` without a note and a zero', async () => {
      const fixture = await f.booking(10000)
      const paymentId = await f.pay(fixture, 'cash', 10000)
      for (const body of [
        { ...CORRECTION, amountMinor: 1000, forged: true },
        { target: 'credit', reason: 'surplus', amountMinor: 1000 },
        { target: 'credit', reason: 'customer_cancelled', amountMinor: 1000 },
        { target: 'credit', reason: 'other', amountMinor: 1000 },
        { target: 'credit', reason: 'other', note: '   ', amountMinor: 1000 },
        { target: 'credit', reason: 'other', note: 'x'.repeat(201), amountMinor: 1000 },
        { ...CORRECTION, amountMinor: 0 },
      ])
        await refund(paymentId, body).expect(400)
      expect(await f.refundsOf({ paymentId })).toEqual([])
    })
  })

  describe('the correction on an active booking', () => {
    it('reopens what is owed, syncs the status, and writes nothing down', async () => {
      const fixture = await f.booking(30000)
      const paymentId = await f.pay(fixture, 'cash', 30000)
      expect(await f.statusOf(fixture.bookingId)).toBe('confirmed_paid')
      const revenue = await f.accountSum('revenue')

      const res = await refund(paymentId, { ...CORRECTION, amountMinor: 10000 }).expect(201)
      expect(res.body).toEqual([
        {
          id: expect.any(String),
          paymentId,
          amountMinor: 10000,
          target: 'original_method',
          tender: 'cash',
          status: 'accepted',
          reason: 'recording_error',
          hasNote: false,
          at: expect.any(String),
          staffName: expect.any(String),
        },
      ])
      expect(await f.statusOf(fixture.bookingId)).toBe('confirmed_unpaid')
      expect(await owedOf(fixture.bookingId)).toEqual(
        expect.objectContaining({ state: 'partly_paid', settledMinor: 20000, outstandingMinor: 10000 }),
      )
      expect(await f.orderBalance(fixture.orderId)).toBe(10000)
      expect((await f.accountSum('revenue')) - revenue).toBe(0)
      expect(await f.ledgerSum()).toBe(0)
    })

    it('a double tap answers the first rows and posts once', async () => {
      const fixture = await f.booking(30000)
      const paymentId = await f.pay(fixture, 'card_terminal', 30000)
      const id = randomUUID()
      const first = await refund(paymentId, { ...CORRECTION, amountMinor: 5000 }, undefined, id).expect(201)
      const second = await refund(paymentId, { ...CORRECTION, amountMinor: 5000 }, undefined, id).expect(201)
      expect(second.body).toEqual(first.body)
      expect(await f.refundsOf({ paymentId })).toHaveLength(1)
    })
  })

  describe('goodwill on money that is over', () => {
    it('on an ended booking it also writes down, so a refund creates no debt', async () => {
      const profile = await f.onJih((tx) => deskProfile(tx, { firstName: 'QE', lastName: 'Sleva', phoneE164: null }))
      const fixture = await f.booking(30000, profile)
      const paymentId = await f.pay(fixture, 'cash', 30000)
      await f.onJih((tx) => tx.booking.update({ where: { id: fixture.bookingId }, data: { status: 'completed' } }))
      const revenue = await f.accountSum('revenue')

      await refund(paymentId, { target: 'credit', reason: 'service_problem', amountMinor: 12000 }).expect(201)

      expect(await f.creditOf(profile)).toBe(12000)
      expect(await f.orderBalance(fixture.orderId)).toBe(0)
      expect((await f.accountSum('revenue')) - revenue).toBe(12000)
      expect(await f.statusOf(fixture.bookingId)).toBe('completed')
      expect(await f.ledgerSum()).toBe(0)
      const owed = await f.onJih(async (tx) => {
        const settlement = f.app.get<import('../../src/sales/settlement/settlement.port').Settlement>(
          (await import('../../src/sales/settlement/settlement.port')).SETTLEMENT,
        )
        return settlement.owedPastDue(tx, profile, new Date('2099-01-01'))
      })
      expect(owed).toBe(0)
    })

    it('a fee is written down however the booking stands', async () => {
      const profile = await f.onJih((tx) => deskProfile(tx, { firstName: 'QE', lastName: 'Poplatek', phoneE164: null }))
      const fixture = await f.booking(30000, profile)
      await f.onJih((tx) => tx.booking.update({ where: { id: fixture.bookingId }, data: { status: 'no_show' } }))
      const fee = await f.onJih(async (tx) => {
        const part = await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId: fixture.orderId,
            seq: 2,
            purpose: 'fee',
            amountMinor: 5000,
            dueAt: new Date(),
          },
          select: { id: true },
        })
        return part.id
      })
      const { adjustmentEntries, postLedger } = await import('../../src/sales/ledger/posting')
      await f.onJih((tx) =>
        postLedger(tx, {
          kind: 'order_adjustment',
          actor: { kind: 'system', staffId: null },
          occurredAt: new Date(),
          entries: [
            ...adjustmentEntries(
              fixture.orderId,
              { orderDuePartId: fixture.duePartId, bookingId: fixture.bookingId },
              -30000,
            ),
            ...adjustmentEntries(fixture.orderId, { orderDuePartId: fee, bookingId: fixture.bookingId }, 5000),
          ],
        }),
      )
      const paymentId = await f.pay({ ...fixture, duePartId: fee }, 'cash', 5000)
      await refund(paymentId, { target: 'credit', reason: 'customer_request', amountMinor: 5000 }).expect(201)
      expect(await f.orderBalance(fixture.orderId)).toBe(0)
      expect(await f.creditOf(profile)).toBe(5000)
    })
  })

  describe('GET …/refunds/preview: what would be handed over', () => {
    const previewOf = (
      paymentId: string,
      amountMinor: number,
      target = 'original_method',
      identity: TestUsername = 'test-reception-refund',
    ) =>
      request(f.app.getHttpServer())
        .get(`${refundsUrl(paymentId)}/${REFUND_PREVIEW_PATH}`)
        .query({ amountMinor, target })
        .set(getAuthHeader(identity))

    it('is staff-only, needs the Refund permission, and sees nothing of another centre', async () => {
      const fixture = await f.booking(10000)
      const paymentId = await f.pay(fixture, 'cash', 10000)
      await expectStaffProtected(
        f.app,
        'get',
        `${refundsUrl(paymentId)}/${REFUND_PREVIEW_PATH}?amountMinor=100&target=credit`,
        {
          minRole: StaffRoleEnum.RECEPTION,
        },
      )
      await previewOf(paymentId, 100, 'credit', 'test-reception').expect(403)
    })

    it('cash: the figure the drawer and the credit note then record', async () => {
      const fixture = await f.booking(10000)
      const paymentId = await f.pay(fixture, 'cash', 10000)
      const before = await f.accountSum('cash')
      expect((await previewOf(paymentId, 4625).expect(200)).body).toEqual({
        amountMinor: 4625,
        roundingMinor: -25,
        handedOverMinor: 4600,
      })
      const [row] = (await refund(paymentId, { ...CORRECTION, amountMinor: 4625 }).expect(201)).body as { id: string }[]
      expect((await f.accountSum('cash')) - before).toBe(-4600)
      const note = await f.onJih((tx) => tx.billingDocument.findFirstOrThrow({ where: { refundId: row?.id } }))
      expect(note.totalMinor).toBe(4600)
    })

    it('over two bookings it rounds twice, as the refund does', async () => {
      const fixture = await f.booking(5050)
      const sibling = await f.sibling(fixture, 5050)
      const paid = await request(f.app.getHttpServer())
        .post(centreUrl('jih', `/${RECEPTION_PAYMENTS_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({
          clientRequestId: randomUUID(),
          items: [fixture, sibling].map(({ duePartId, bookingId }) => ({ duePartId, bookingId, amountMinor: 5050 })),
          tenders: [{ tender: 'cash', amountMinor: 10100 }],
        })
        .expect(201)
      const paymentId = (paid.body as { payments: { id: string }[] }).payments[0]?.id ?? ''
      const { handedOverMinor } = (await previewOf(paymentId, 10100).expect(200)).body as { handedOverMinor: number }
      const rows = (await refund(paymentId, { ...CORRECTION, amountMinor: 10100 }).expect(201)).body as { id: string }[]
      const written = await f.refundsOf({ paymentId })
      expect(rows).toHaveLength(2)
      expect(handedOverMinor).toBe(written.reduce((sum, row) => sum + row.amountMinor + row.roundingMinor, 0))
      expect(handedOverMinor).toBe(10200)
    })

    it('to credit, and on a terminal, nothing rounds', async () => {
      const cash = await f.pay(await f.booking(10000), 'cash', 10000)
      const terminal = await f.pay(await f.booking(10000), 'card_terminal', 10000)
      expect((await previewOf(cash, 4625, 'credit').expect(200)).body.handedOverMinor).toBe(4625)
      expect((await previewOf(terminal, 4625).expect(200)).body.handedOverMinor).toBe(4625)
    })

    it('answers as the refund would: above the limit, a bad query, an unknown payment', async () => {
      const paymentId = await f.pay(await f.booking(10000), 'cash', 10000)
      const large = await previewOf(paymentId, 10001).expect(409)
      expect(large.body).toMatchObject({ code: 'REFUND_TOO_LARGE', details: ['10000'] })
      await previewOf(paymentId, 0).expect(400)
      await previewOf(randomUUID(), 100).expect(404)
    })
  })

  describe('the limit', () => {
    it('above what is refundable is 409 with the figure, across two refunds', async () => {
      const fixture = await f.booking(30000)
      const paymentId = await f.pay(fixture, 'cash', 30000)
      const large = await refund(paymentId, { ...CORRECTION, amountMinor: 30001 }).expect(409)
      expect(large.body).toEqual({
        statusCode: 409,
        code: 'REFUND_TOO_LARGE',
        message: 'This is more than can still be refunded of this payment.',
        details: ['30000'],
      })
      await refund(paymentId, { ...CORRECTION, amountMinor: 20000 }).expect(201)
      const rest = await refund(paymentId, { ...CORRECTION, amountMinor: 10001 }).expect(409)
      expect(rest.body.details).toEqual(['10000'])
      await refund(paymentId, { ...CORRECTION, amountMinor: 10000 }).expect(201)
      expect((await refund(paymentId, { ...CORRECTION, amountMinor: 1 }).expect(409)).body.details).toEqual(['0'])
    })

    it('a rounded cash payment refunds whole, in the order money (P13)', async () => {
      const fixture = await f.booking(37049)
      const before = { cash: await f.accountSum('cash'), rounding: await f.accountSum('cash_rounding') }
      const paymentId = await f.pay(fixture, 'cash', 37049, 40000)
      expect((await refund(paymentId, { ...CORRECTION, amountMinor: 37050 }).expect(409)).body.details).toEqual([
        '37049',
      ])
      await refund(paymentId, { ...CORRECTION, amountMinor: 37049 }).expect(201)
      expect(await f.refundsOf({ paymentId })).toEqual([
        expect.objectContaining({ amountMinor: 37049, roundingMinor: -49 }),
      ])
      expect({
        cash: (await f.accountSum('cash')) - before.cash,
        rounding: (await f.accountSum('cash_rounding')) - before.rounding,
      }).toEqual({ cash: 0, rounding: 0 })
    })

    it('a failed refund gives its amount back to the limit', async () => {
      const fixture = await f.booking(30000)
      const paymentId = await f.pay(fixture, 'cash', 30000)
      await refund(paymentId, { ...CORRECTION, amountMinor: 30000 }).expect(201)
      await f.onJih((tx) => tx.refund.updateMany({ where: { paymentId }, data: { status: 'failed' } }))
      await refund(paymentId, { ...CORRECTION, amountMinor: 30000 }).expect(201)
    })

    it('a payment that took no money refunds nothing', async () => {
      const fixture = await f.booking(30000)
      const paymentId = await f.payByGateway(fixture, 30000)
      await f.onJih((tx) => tx.payment.update({ where: { id: paymentId }, data: { status: 'cancelled' } }))
      expect((await refund(paymentId, { ...CORRECTION, amountMinor: 1 }).expect(409)).body.details).toEqual(['0'])
    })
  })

  describe('a multi-order payment', () => {
    it('writes one refund per order, under one request id, and a replay answers them all', async () => {
      const profile = await f.onJih((tx) => deskProfile(tx, { firstName: 'QE', lastName: 'Dvě', phoneE164: null }))
      const a = await f.booking(10000, profile)
      const b = await f.booking(20000, profile)
      const res = await request(f.app.getHttpServer())
        .post(centreUrl('jih', '/reception/payments'))
        .set(getAuthHeader('test-reception'))
        .send({
          clientRequestId: randomUUID(),
          items: [
            { duePartId: a.duePartId, bookingId: a.bookingId, amountMinor: 10000 },
            { duePartId: b.duePartId, bookingId: b.bookingId, amountMinor: 20000 },
          ],
          tenders: [{ tender: 'card_terminal', amountMinor: 30000 }],
        })
        .expect(201)
      const paymentId = (res.body as { payments: { id: string }[] }).payments[0]?.id ?? ''
      const id = randomUUID()
      const first = await refund(paymentId, { ...CORRECTION, amountMinor: 25000 }, undefined, id).expect(201)
      expect(first.body).toHaveLength(2)
      expect((first.body as { amountMinor: number }[]).map((r) => r.amountMinor).sort((x, y) => x - y)).toEqual([
        5000, 20000,
      ])
      const again = await refund(paymentId, { ...CORRECTION, amountMinor: 25000 }, undefined, id).expect(201)
      expect(again.body).toEqual(first.body)
      expect(await f.statusOf(a.bookingId)).toBe('confirmed_unpaid')
      expect(await f.statusOf(b.bookingId)).toBe('confirmed_unpaid')
      expect(await f.ledgerSum()).toBe(0)
    })
  })

  it('audit: amounts and codes, no note', async () => {
    const fixture = await f.booking(30000)
    const paymentId = await f.pay(fixture, 'cash', 30000)
    const res = await refund(paymentId, {
      target: 'credit',
      reason: 'other',
      note: 'Jan Novák si stěžoval',
      amountMinor: 5000,
    }).expect(201)
    const [row] = res.body as { id: string; hasNote: boolean }[]
    expect(row?.hasNote).toBe(true)
    const audit = await f.onJih((tx) =>
      tx.auditLogEntry.findFirstOrThrow({ where: { entityType: 'Refund', entityId: row?.id ?? '' } }),
    )
    expect(audit.newValues).toEqual(
      expect.objectContaining({ amountMinor: 5000, reason: 'other', hasNote: true, target: 'credit', paymentId }),
    )
    expect(JSON.stringify([audit.oldValues, audit.newValues])).not.toContain('Novák')
  })
})
