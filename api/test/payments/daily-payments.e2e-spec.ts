import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import {
  DAILY_EXPORT_PATH,
  DAILY_PATH,
  PAYMENT_REFUNDS_PATH,
  PAYMENTS_PATH,
  RECEPTION_PAYMENTS_PATH,
} from '../../src/payments/config'
import { DailyPaymentsDto } from '../../src/payments/daily/daily-payments.dto'
import { DailyMethodEnum } from '../../src/payments/daily/daily-payments.enum'
import { methodOf } from '../../src/payments/daily/daily-payments.mapper'
import { creditBalance } from '../../src/sales/ledger/balances'
import { anonymiseProfile } from '../utils/anonymised.utils'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { JIH, RefundFixture, RefundFixtures, refundFixtures } from './refund-fixtures'

const BASE = `/${RECEPTION_PAYMENTS_PATH}`
const DAILY = centreUrl('jih', `${BASE}/${DAILY_PATH}`)
const EXPORT = centreUrl('jih', `${BASE}/${DAILY_EXPORT_PATH}`)
const CORRECTION = { target: 'original_method', reason: 'recording_error' }

/** A day of its own per test: nothing else in the suite is ever on it. */
let nextDay = 0
const freshDay = (): string => {
  nextDay += 1
  return `2031-01-${String(nextDay).padStart(2, '0')}`
}
/** Midday in Prague, in January: UTC+1. */
const noonOf = (date: string, minute = 0): Date => new Date(`${date}T11:${String(minute).padStart(2, '0')}:00.000Z`)

/** `GET /reception/payments/daily`, `POST …/daily/export` (PAY-5, payments design §2.14, plan T8). */
describe('DailyPaymentsController', () => {
  let f: RefundFixtures

  const daily = async (date: string, params: Record<string, string | number> = {}) =>
    (
      await request(f.app.getHttpServer())
        .get(DAILY)
        .query({ date, ...params })
        .set(getAuthHeader('test-reception'))
        .expect(200)
    ).body as DailyPaymentsDto

  const csv = async (body: Record<string, unknown>): Promise<string> => {
    const res = await request(f.app.getHttpServer())
      .post(EXPORT)
      .set(getAuthHeader('test-reception'))
      .send(body)
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () => {
          done(null, Buffer.concat(chunks).toString('utf8'))
        })
      })
      .expect(200)
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8')
    return res.body as string
  }

  /** The route writes `now`; a test's money goes on its own day. */
  const onDay = (paymentId: string, at: Date) =>
    f.onJih((tx) => tx.payment.update({ where: { id: paymentId }, data: { paidAt: at } }))

  const pay = async (
    tender: 'cash' | 'card_terminal',
    amountMinor: number,
    at: Date,
    fixture?: RefundFixture,
  ): Promise<string> => {
    const paymentId = await f.pay(fixture ?? (await f.booking(amountMinor)), tender, amountMinor)
    await onDay(paymentId, at)
    return paymentId
  }

  const refund = async (paymentId: string, body: Record<string, unknown>, at: Date): Promise<string> => {
    const res = await request(f.app.getHttpServer())
      .post(centreUrl('jih', `/${PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFUNDS_PATH}`))
      .set(getAuthHeader('test-reception-refund'))
      .send({ clientRequestId: randomUUID(), ...body })
      .expect(201)
    const [row] = res.body as { id: string }[]
    if (!row) throw new Error('A refund answers its rows.')
    await f.onJih((tx) => tx.refund.update({ where: { id: row.id }, data: { acceptedAt: at } }))
    return row.id
  }

  const staffOf = async (
    username: 'test-reception' | 'test-reception-refund' | 'test-centre-admin',
  ): Promise<string> => {
    const userAccountId = await accountIdOf(f.db, username)
    return f.onJih(async (tx) => {
      const { id } = await tx.staffMember.findFirstOrThrow({ where: { centreId: JIH, userAccountId } })
      return id
    })
  }

  /** An order with no booking, as a top-up or a product sale writes it. */
  const lineOnlyPayment = (kind: 'credit_top_up' | 'product', label: string | null, at: Date, amountMinor = 100000) =>
    f.onJih(async (tx) => {
      const { id: orderId } = await tx.order.create({
        data: { centreId: JIH, customerProfileId: PEOPLE_IDS.jihCustomer, currency: 'CZK' },
      })
      await tx.orderLine.create({
        data: {
          centreId: JIH,
          orderId,
          kind,
          label,
          quantity: 1,
          unitPriceMinor: amountMinor,
          amountMinor,
          vatRateBp: 0,
        },
      })
      const part = await tx.orderDuePart.create({
        data: { centreId: JIH, orderId, seq: 0, purpose: 'charge', amountMinor, dueAt: at },
      })
      const payment = await tx.payment.create({
        data: {
          centreId: JIH,
          customerProfileId: PEOPLE_IDS.jihCustomer,
          tender: 'card_terminal',
          status: 'paid',
          amountMinor,
          currency: 'CZK',
          paidAt: at,
        },
      })
      await tx.paymentPart.create({
        data: { centreId: JIH, paymentId: payment.id, orderId, orderDuePartId: part.id, amountMinor },
      })
      return payment.id
    })

  beforeAll(async () => {
    f = await refundFixtures()
  })

  afterAll(async () => {
    await f.app.close()
  })

  describe('security', () => {
    const date = '2031-02-01'

    it('reads from reception up, and sees nothing of another centre', async () => {
      await expectStaffProtected(f.app, 'get', `${DAILY}?date=${date}`, { minRole: StaffRoleEnum.RECEPTION })
      await expectStaffProtected(f.app, 'post', EXPORT, { minRole: StaffRoleEnum.RECEPTION })
      await expectForeignCentre404(f.app, 'get', centreUrl('sever', `${BASE}/${DAILY_PATH}?date=${date}`))
      await expectForeignCentre404(f.app, 'post', centreUrl('sever', `${BASE}/${DAILY_EXPORT_PATH}`), { date })
    })

    it('whitelists the query and the body, and needs a real date', async () => {
      const server = f.app.getHttpServer()
      const auth = getAuthHeader('test-reception')
      for (const query of [{}, { date: '2031-02-30' }, { date }, { date, forged: 'x' }, { date, staffMemberId: 'x' }]) {
        const res = await request(server).get(DAILY).query(query).set(auth)
        expect(res.status).toBe('date' in query && query.date === date && Object.keys(query).length === 1 ? 200 : 400)
      }
      await request(server).post(EXPORT).set(auth).send({ date, forged: true }).expect(400)
    })

    it('`daily` is not read as a payment id', async () => {
      await daily(date)
    })
  })

  describe('the day', () => {
    it('is the centre-local day across midnight, as instants', async () => {
      const date = '2031-01-28'
      // Prague is UTC+1 in January: the day runs from 23:00 UTC the evening before.
      const start = new Date(`${date}T00:00:00.000Z`)
      const justBefore = await pay('cash', 10000, new Date(start.getTime() - 3_600_000 - 1))
      const first = await pay('cash', 20000, new Date(start.getTime() - 3_600_000))
      const last = await pay('cash', 30000, new Date(start.getTime() + 23 * 3_600_000 - 1))
      const justAfter = await pay('cash', 40000, new Date(start.getTime() + 23 * 3_600_000))
      const { rows } = await daily(date)
      expect(rows.data.map((row) => row.paymentId)).toEqual([last, first])
      expect(rows.data.map((row) => row.paymentId)).not.toEqual(expect.arrayContaining([justBefore, justAfter]))
    })

    it.each([
      ['spring forward, 23 hours', '2031-03-30', '2031-03-29T23:00:00.000Z', '2031-03-30T22:00:00.000Z'],
      ['fall back, 25 hours', '2031-10-26', '2031-10-25T22:00:00.000Z', '2031-10-26T23:00:00.000Z'],
    ])('is as long as it is on a DST change: %s', async (_name, date, from, to) => {
      const before = await pay('cash', 10000, new Date(new Date(from).getTime() - 1))
      const first = await pay('cash', 10000, new Date(from))
      const last = await pay('cash', 10000, new Date(new Date(to).getTime() - 1))
      const after = await pay('cash', 10000, new Date(to))
      const ids = (await daily(date)).rows.data.map((row) => row.paymentId)
      expect(ids).toEqual([last, first])
      expect(ids).not.toEqual(expect.arrayContaining([before, after]))
    })

    // Breaker S4: two people whose short names match read by their full names; a unique one stays short.
    it('an empty day answers empty lists, and all five methods at 0', async () => {
      const date = '2031-04-15'
      const body = await daily(date)
      const zero = { count: 0, refundCount: 0, testCount: 0, sumMinor: 0 }
      expect(body).toEqual({
        date,
        currency: 'CZK',
        rows: { data: [], pageSize: 100, pageNumber: 0, pageCount: 0, total: 0 },
        byMethod: [
          { method: 'cash', ...zero },
          { method: 'card_terminal', ...zero },
          { method: 'online', ...zero },
          { method: 'voucher', ...zero },
          { method: 'credit', ...zero },
        ],
        byStaff: [],
        staffOptions: expect.arrayContaining([
          { staffMemberId: await staffOf('test-reception'), name: 'Test Reception' },
          { staffMemberId: await staffOf('test-reception-refund'), name: 'Test ReceptionRefund' },
          { staffMemberId: await staffOf('test-centre-admin'), name: 'Test C.' },
        ]),
        drawer: { cashInMinor: 0, cashOutMinor: 0, cashNetMinor: 0 },
      })
    })
  })

  describe('rows and sums', () => {
    it('methods, staff and a refund agree with the rows, the refund negative and newest first', async () => {
      const date = freshDay()
      const cash = await pay('cash', 55500, noonOf(date, 1))
      const terminal = await pay('card_terminal', 40000, noonOf(date, 2))
      const online = await f.payByGateway(await f.booking(37000), 37000, false)
      await onDay(online, noonOf(date, 3))
      const returned = await refund(cash, { ...CORRECTION, amountMinor: 12000 }, noonOf(date, 4))
      const reception = await staffOf('test-reception')
      const refunder = await staffOf('test-reception-refund')

      const body = await daily(date)
      expect(body.rows.data.map(({ kind, id, method, amountMinor }) => ({ kind, id, method, amountMinor }))).toEqual([
        { kind: 'refund', id: returned, method: 'cash', amountMinor: -12000 },
        { kind: 'payment', id: online, method: 'online', amountMinor: 37000 },
        { kind: 'payment', id: terminal, method: 'card_terminal', amountMinor: 40000 },
        { kind: 'payment', id: cash, method: 'cash', amountMinor: 55500 },
      ])
      expect(body.rows.total).toBe(4)
      expect(body.byMethod).toEqual([
        { method: 'cash', count: 1, refundCount: 1, testCount: 0, sumMinor: 43500 },
        { method: 'card_terminal', count: 1, refundCount: 0, testCount: 0, sumMinor: 40000 },
        { method: 'online', count: 1, refundCount: 0, testCount: 0, sumMinor: 37000 },
        { method: 'voucher', count: 0, refundCount: 0, testCount: 0, sumMinor: 0 },
        { method: 'credit', count: 0, refundCount: 0, testCount: 0, sumMinor: 0 },
      ])
      expect(body.byStaff).toEqual([
        { staffMemberId: reception, name: 'Test Reception', count: 2, refundCount: 0, sumMinor: 95500 },
        { staffMemberId: refunder, name: 'Test ReceptionRefund', count: 0, refundCount: 1, sumMinor: -12000 },
      ])
      expect(body.drawer).toEqual({ cashInMinor: 55500, cashOutMinor: 12000, cashNetMinor: 43500 })

      // Rows and sums agree, row by row.
      const rowSum = body.rows.data.reduce((sum, row) => sum + row.amountMinor, 0)
      expect(body.byMethod.reduce((sum, row) => sum + row.sumMinor, 0)).toBe(rowSum)
      // Online has no staff member; every other row is on someone's line.
      expect(body.byStaff.reduce((sum, row) => sum + row.sumMinor, 0)).toBe(rowSum - 37000)

      const [refundRow, onlineRow, , cashRow] = body.rows.data
      expect(onlineRow?.staffName).toBeNull()
      expect(cashRow).toEqual({
        id: cash,
        kind: 'payment',
        paymentId: cash,
        at: noonOf(date, 1).toISOString(),
        customer: { id: PEOPLE_IDS.jihCustomer, name: expect.any(String), anonymised: false },
        item: { kind: 'booking', names: ['Kurt 4'], withFee: false },
        method: 'cash',
        staffName: 'Test Reception',
        amountMinor: 55500,
        documentNumber: expect.any(String),
        testMode: false,
      })
      expect(refundRow).toEqual(
        expect.objectContaining({
          paymentId: cash,
          item: { kind: 'booking', names: ['Kurt 4'], withFee: false },
          staffName: 'Test ReceptionRefund',
          documentNumber: expect.any(String),
        }),
      )
    })

    it('the staff filter narrows the rows and every sum, and leaves the choices', async () => {
      const date = freshDay()
      const paid = await pay('cash', 30000, noonOf(date, 1))
      const returned = await refund(paid, { ...CORRECTION, amountMinor: 5000 }, noonOf(date, 2))
      const refunder = await staffOf('test-reception-refund')
      const body = await daily(date, { staffMemberId: refunder })
      expect(body.rows.data.map((row) => row.id)).toEqual([returned])
      expect(body.rows.total).toBe(1)
      expect(body.byMethod[0]).toEqual({ method: 'cash', count: 0, refundCount: 1, testCount: 0, sumMinor: -5000 })
      expect(body.byStaff).toEqual([
        { staffMemberId: refunder, name: 'Test ReceptionRefund', count: 0, refundCount: 1, sumMinor: -5000 },
      ])
      expect(body.drawer).toEqual({ cashInMinor: 0, cashOutMinor: 5000, cashNetMinor: -5000 })
      expect(body.staffOptions.map((option) => option.staffMemberId)).toContain(await staffOf('test-reception'))

      const nobody = await daily(date, { staffMemberId: randomUUID() })
      expect(nobody.rows.total).toBe(0)
    })

    it('pages one total order over payments and refunds', async () => {
      const date = freshDay()
      const first = await pay('cash', 20000, noonOf(date, 1))
      const second = await pay('cash', 20000, noonOf(date, 1))
      const returned = await refund(first, { ...CORRECTION, amountMinor: 1000 }, noonOf(date, 1))
      const all = (await daily(date)).rows.data.map((row) => row.id)
      expect(new Set(all)).toEqual(new Set([first, second, returned]))
      const paged = [
        ...(await daily(date, { pageSize: 2, pageNumber: 0 })).rows.data,
        ...(await daily(date, { pageSize: 2, pageNumber: 1 })).rows.data,
      ].map((row) => row.id)
      expect(paged).toEqual(all)
      const page = (await daily(date, { pageSize: 2, pageNumber: 1 })).rows
      expect({
        pageSize: page.pageSize,
        pageNumber: page.pageNumber,
        pageCount: page.pageCount,
        total: page.total,
      }).toEqual({ pageSize: 2, pageNumber: 1, pageCount: 2, total: 3 })
    })

    it('a test row is shown apart and in no sum, its refund neither', async () => {
      const date = freshDay()
      const live = await pay('cash', 10000, noonOf(date, 1))
      const test = await f.payByGateway(await f.booking(37000), 37000, true)
      await onDay(test, noonOf(date, 2))
      const body = await daily(date)
      expect(body.rows.total).toBe(2)
      expect(body.rows.data.find((row) => row.id === test)).toEqual(
        expect.objectContaining({ testMode: true, method: 'online', amountMinor: 37000, staffName: null }),
      )
      expect(body.rows.data.find((row) => row.id === live)?.testMode).toBe(false)
      expect(body.byMethod[2]).toEqual({ method: 'online', count: 0, refundCount: 0, testCount: 1, sumMinor: 0 })
      expect(body.drawer.cashNetMinor).toBe(10000)
    })

    it('a rounded cash payment refunded whole brings the drawer back to 0 (P13)', async () => {
      const date = freshDay()
      const fixture = await f.booking(10040)
      const paymentId = await pay('cash', 10040, noonOf(date, 1), fixture)
      await refund(paymentId, { ...CORRECTION, amountMinor: 10040 }, noonOf(date, 2))
      const body = await daily(date)
      expect(body.rows.data.map((row) => row.amountMinor)).toEqual([-10000, 10000])
      expect(body.drawer).toEqual({ cashInMinor: 10000, cashOutMinor: 10000, cashNetMinor: 0 })
      expect(body.byMethod[0]?.sumMinor).toBe(0)
      expect(await f.ledgerSum()).toBe(0)
    })
  })

  describe('money that did not come in or go out', () => {
    it('the method is a function of the tender: a null tender counts in none, a voucher and credit in their own', () => {
      expect(methodOf('cash')).toBe(DailyMethodEnum.CASH)
      expect(methodOf('card_terminal')).toBe(DailyMethodEnum.CARD_TERMINAL)
      expect(methodOf('gateway')).toBe(DailyMethodEnum.ONLINE)
      expect(methodOf('credit')).toBe(DailyMethodEnum.CREDIT)
      expect(methodOf('voucher')).toBe(DailyMethodEnum.VOUCHER)
      expect(methodOf(null)).toBeNull()
    })

    it('a refund to credit, tender null, is in no row, no method and not in the drawer', async () => {
      const date = freshDay()
      const paymentId = await pay('cash', 30000, noonOf(date, 1))
      await refund(paymentId, { target: 'credit', reason: 'recording_error', amountMinor: 10000 }, noonOf(date, 2))
      expect(await f.refundsOf({ paymentId })).toEqual([expect.objectContaining({ tender: null, status: 'accepted' })])
      const body = await daily(date)
      expect(body.rows.data.map((row) => row.id)).toEqual([paymentId])
      expect(body.byMethod[0]).toEqual({ method: 'cash', count: 1, refundCount: 0, testCount: 0, sumMinor: 30000 })
      expect(body.drawer).toEqual({ cashInMinor: 30000, cashOutMinor: 0, cashNetMinor: 30000 })
    })

    it('a draw on credit is its own row "Z kreditu": outside the drawer, "online" and what the staff took in', async () => {
      const date = freshDay()
      const reception = await staffOf('test-reception')
      const cash = await pay('cash', 10000, noonOf(date, 1))
      const draw = (testMode: boolean, minute: number) =>
        f.onJih((tx) =>
          tx.payment.create({
            data: {
              centreId: JIH,
              customerProfileId: PEOPLE_IDS.jihCustomer,
              tender: 'credit',
              status: 'paid',
              amountMinor: 29600,
              currency: 'CZK',
              testMode,
              recordedByStaffId: testMode ? null : reception,
              paidAt: noonOf(date, minute),
            },
          }),
        )
      const { id: live } = await draw(false, 2)
      const { id: test } = await draw(true, 3)
      const body = await daily(date)
      expect(body.rows.total).toBe(3)
      expect(body.rows.data.find((row) => row.id === live)).toEqual(
        expect.objectContaining({ method: 'credit', amountMinor: 29600, testMode: false }),
      )
      expect(body.rows.data.find((row) => row.id === test)).toEqual(
        expect.objectContaining({ method: 'credit', amountMinor: 29600, testMode: true }),
      )
      expect(body.rows.data.find((row) => row.id === cash)?.method).toBe('cash')
      expect(body.byMethod).toEqual([
        { method: 'cash', count: 1, refundCount: 0, testCount: 0, sumMinor: 10000 },
        { method: 'card_terminal', count: 0, refundCount: 0, testCount: 0, sumMinor: 0 },
        { method: 'online', count: 0, refundCount: 0, testCount: 0, sumMinor: 0 },
        { method: 'voucher', count: 0, refundCount: 0, testCount: 0, sumMinor: 0 },
        { method: 'credit', count: 1, refundCount: 0, testCount: 1, sumMinor: 29600 },
      ])
      expect(body.drawer).toEqual({ cashInMinor: 10000, cashOutMinor: 0, cashNetMinor: 10000 })
      expect(body.byStaff).toEqual([
        { staffMemberId: reception, name: 'Test Reception', count: 1, refundCount: 0, sumMinor: 10000 },
      ])
      expect((await csv({ date })).slice(1).trimEnd().split('\r\n')).toEqual([
        'Čas;Položka;Způsob;Personál;Částka;Číslo dokladu',
        expect.stringMatching(/^12:02;Jiná položka;Z kreditu;Test Reception;296,00;$/),
        expect.stringMatching(/^12:01;Rezervace Kurt \d;Hotově;Test Reception;100,00;.+$/),
      ])
    })

    it('a staff member with only a draw on credit is on no staff row, and the filter still finds the row', async () => {
      const date = freshDay()
      const reception = await staffOf('test-reception')
      const { id } = await f.onJih((tx) =>
        tx.payment.create({
          data: {
            centreId: JIH,
            customerProfileId: PEOPLE_IDS.jihCustomer,
            tender: 'credit',
            status: 'paid',
            amountMinor: 5000,
            currency: 'CZK',
            recordedByStaffId: reception,
            paidAt: noonOf(date, 1),
          },
        }),
      )
      const body = await daily(date, { staffMemberId: reception })
      expect(body.rows.data.map((row) => row.id)).toEqual([id])
      expect(body.byStaff).toEqual([])
    })

    it('a desk top-up is under its method, and a payout is a `credit_payout` refund in `cashOut`', async () => {
      const date = freshDay()
      const customer = PEOPLE_IDS.jihCustomer
      await f.onJih((tx) =>
        tx.centreSettings.update({
          where: { centreId: JIH },
          data: { creditTopUpPresetsMinor: [100000], creditPayoutAllowed: true },
        }),
      )
      const topUp = await request(f.app.getHttpServer())
        .post(centreUrl('jih', `/reception/customers/${customer}/credit/top-ups`))
        .set(getAuthHeader('test-reception'))
        .send({ clientRequestId: randomUUID(), amountMinor: 100000, tender: 'cash' })
        .expect(201)
      const topUpId = (topUp.body as { payment: { id: string } }).payment.id
      await onDay(topUpId, noonOf(date, 1))
      const availableMinor = await f.onJih((tx) => creditBalance(tx, customer))
      const payout = await request(f.app.getHttpServer())
        .post(centreUrl('jih', `/reception/customers/${customer}/credit/payouts`))
        .set(getAuthHeader('test-reception-refund'))
        .send({ clientRequestId: randomUUID(), expectedMinor: availableMinor, tender: 'cash' })
        .expect(201)
      const payoutId = (payout.body as { id: string }).id
      await f.onJih((tx) => tx.refund.update({ where: { id: payoutId }, data: { acceptedAt: noonOf(date, 2) } }))

      const body = await daily(date)
      expect(body.rows.total).toBe(2)
      expect(body.rows.data).toEqual([
        expect.objectContaining({
          id: payoutId,
          kind: 'refund',
          paymentId: null,
          method: 'cash',
          amountMinor: 0 - availableMinor,
          item: { kind: 'credit_payout', names: [], withFee: false },
          documentNumber: expect.any(String),
        }),
        expect.objectContaining({
          id: topUpId,
          kind: 'payment',
          method: 'cash',
          amountMinor: 100000,
          item: { kind: 'credit_top_up', names: [], withFee: false },
        }),
      ])
      expect(body.byMethod[0]).toEqual({
        method: 'cash',
        count: 1,
        refundCount: 1,
        testCount: 0,
        sumMinor: 100000 - availableMinor,
      })
      expect(body.byMethod[4]).toEqual({ method: 'credit', count: 0, refundCount: 0, testCount: 0, sumMinor: 0 })
      expect(body.drawer).toEqual({
        cashInMinor: 100000,
        cashOutMinor: availableMinor,
        cashNetMinor: 100000 - availableMinor,
      })
      expect((await csv({ date })).slice(1).trimEnd().split('\r\n').slice(1)).toEqual([
        expect.stringMatching(/^12:02;Vrácení · Výplata kreditu;Hotově;.*;-[\d,]+;.+$/),
        expect.stringMatching(/^12:01;Dobití kreditu;Hotově;.*;1000,00;.+$/),
      ])
    })

    it('a refund not accepted, and a payment not paid, moved nothing', async () => {
      const date = freshDay()
      const paymentId = await pay('cash', 30000, noonOf(date, 1))
      const failed = await refund(paymentId, { ...CORRECTION, amountMinor: 1000 }, noonOf(date, 2))
      await f.onJih((tx) => tx.refund.update({ where: { id: failed }, data: { status: 'failed' } }))
      const cancelled = await pay('cash', 50000, noonOf(date, 3))
      await f.onJih((tx) => tx.payment.update({ where: { id: cancelled }, data: { status: 'failed' } }))
      const body = await daily(date)
      expect(body.rows.data.map((row) => row.id)).toEqual([paymentId])
      expect(body.drawer.cashOutMinor).toBe(0)
    })
  })

  describe('labels', () => {
    it('an order with no booking is named by its line', async () => {
      const date = freshDay()
      const topUp = await lineOnlyPayment('credit_top_up', null, noonOf(date, 1))
      const product = await lineOnlyPayment('product', 'Permanentka Squash 10', noonOf(date, 2))
      const { rows } = await daily(date)
      expect(rows.data.find((row) => row.id === topUp)?.item).toEqual({
        kind: 'credit_top_up',
        names: [],
        withFee: false,
      })
      expect(rows.data.find((row) => row.id === product)?.item).toEqual({
        kind: 'product',
        names: ['Permanentka Squash 10'],
        withFee: false,
      })
    })

    it('a fee reads as a fee, alone or paid with a booking', async () => {
      const date = freshDay()
      const fixture = await f.booking(37000)
      const paymentId = await pay('cash', 37000, noonOf(date, 1), fixture)
      const before = await daily(date)
      expect(before.rows.data[0]?.item).toEqual({ kind: 'booking', names: ['Kurt 4'], withFee: false })
      await f.onJih(async (tx) => {
        const fee = await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId: fixture.orderId,
            seq: 9,
            purpose: 'fee',
            amountMinor: 18500,
            dueAt: noonOf(date, 1),
          },
        })
        await tx.paymentPart.create({
          data: {
            centreId: JIH,
            paymentId,
            orderId: fixture.orderId,
            orderDuePartId: fee.id,
            amountMinor: 18500,
          },
        })
      })
      const after = await daily(date)
      expect(after.rows.data[0]?.item).toEqual({ kind: 'booking', names: ['Kurt 4'], withFee: true })
      await f.onJih((tx) => tx.paymentPart.deleteMany({ where: { paymentId, orderDuePart: { purpose: 'charge' } } }))
      const alone = await daily(date)
      expect(alone.rows.data[0]?.item).toEqual({ kind: 'fee', names: [], withFee: false })
    })

    it('a refund of a fee reads as the fee its payment row names, never as the booking', async () => {
      const date = freshDay()
      const fixture = await f.booking(37000)
      const paymentId = await pay('cash', 37000, noonOf(date, 1), fixture)
      const refundId = await refund(paymentId, { ...CORRECTION, amountMinor: 1000 }, noonOf(date, 2))
      await f.onJih(async (tx) => {
        const fee = await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId: fixture.orderId,
            seq: 9,
            purpose: 'fee',
            amountMinor: 37000,
            dueAt: noonOf(date, 1),
          },
        })
        await tx.paymentPart.updateMany({ where: { paymentId }, data: { orderDuePartId: fee.id } })
      })
      const items = (await daily(date)).rows.data.map((row) => ({ id: row.id, item: row.item }))
      expect(items).toEqual([
        { id: refundId, item: { kind: 'fee', names: [], withFee: false } },
        { id: paymentId, item: { kind: 'fee', names: [], withFee: false } },
      ])
    })

    it('a customer reads by the current name: merged to the survivor, anonymised by the label', async () => {
      const date = freshDay()
      const merged = await pay('cash', 10000, noonOf(date, 1), await f.booking(10000, PEOPLE_IDS.walkIn))
      const anonymised = await pay('cash', 10000, noonOf(date, 2), await f.booking(10000, PEOPLE_IDS.jihWatch))
      await f.onJih(async (tx) => {
        await tx.customerProfile.update({
          where: { id: PEOPLE_IDS.walkIn },
          data: { mergedIntoId: PEOPLE_IDS.jihTrusted, mergedAt: new Date() },
        })
        await anonymiseProfile(tx, PEOPLE_IDS.jihWatch, new Date())
      })
      const { rows } = await daily(date)
      expect(rows.data.find((row) => row.id === merged)?.customer.id).toBe(PEOPLE_IDS.jihTrusted)
      expect(rows.data.find((row) => row.id === anonymised)?.customer).toEqual({
        id: PEOPLE_IDS.jihWatch,
        name: 'Anonymizovaný profil',
        anonymised: true,
      })
      await f.onJih((tx) =>
        tx.customerProfile.update({ where: { id: PEOPLE_IDS.walkIn }, data: { mergedIntoId: null, mergedAt: null } }),
      )
    })
  })

  describe('the file', () => {
    it('has its six columns, the rows with a refund negative, no customer name and no test row', async () => {
      const date = freshDay()
      const paymentId = await pay('cash', 55500, noonOf(date, 1))
      await refund(paymentId, { ...CORRECTION, amountMinor: 12000 }, noonOf(date, 2))
      const test = await f.payByGateway(await f.booking(37000), 37000, true)
      await onDay(test, noonOf(date, 3))

      const file = await csv({ date })
      const lines = file.slice(1).trimEnd().split('\r\n')
      expect(lines).toEqual([
        'Čas;Položka;Způsob;Personál;Částka;Číslo dokladu',
        expect.stringMatching(/^12:02;Vrácení · Rezervace Kurt 4;Hotově;Test ReceptionRefund;-120,00;.+$/),
        expect.stringMatching(/^12:01;Rezervace Kurt 4;Hotově;Test Reception;555,00;.+$/),
      ])

      const { firstName, lastName } = await f.onJih((tx) =>
        tx.person.findFirstOrThrow({
          where: { centreId: JIH, customerProfileId: PEOPLE_IDS.jihCustomer, relation: 'self' },
          select: { firstName: true, lastName: true },
        }),
      )
      expect((await daily(date)).rows.data[1]?.customer.name).toContain(lastName)
      expect(file).not.toContain(lastName)
      expect(file).not.toContain(firstName)
    })

    it('guards a centre-entered name that would run as a formula', async () => {
      const date = freshDay()
      await pay('cash', 10000, noonOf(date, 1))
      const resourceId = CATALOGUE_IDS.resources.squashKurt4
      await f.onJih((tx) => tx.resource.update({ where: { id: resourceId }, data: { name: '=HYPERLINK("x")' } }))
      try {
        const file = await csv({ date })
        // Behind the word "Rezervace" it starts no cell; the guard quotes what it carries all the same.
        expect(file).toContain('"Rezervace =HYPERLINK(""x"")"')
      } finally {
        await f.onJih((tx) => tx.resource.update({ where: { id: resourceId }, data: { name: 'Kurt 4' } }))
      }
      const product = freshDay()
      await lineOnlyPayment('product', '=cmd|calc', noonOf(product), 100)
      // A product's own name starts the cell: the apostrophe keeps Excel from running it.
      expect(await csv({ date: product })).toContain(`"'=cmd|calc"`)
    })

    it('an empty day is the header alone, and the staff filter holds', async () => {
      const date = freshDay()
      expect((await csv({ date })).trimEnd().split('\r\n')).toHaveLength(1)
      await pay('cash', 10000, noonOf(date, 1))
      const refunder = await staffOf('test-reception-refund')
      expect((await csv({ date, staffMemberId: refunder })).trimEnd().split('\r\n')).toHaveLength(1)
      expect(
        (await csv({ date, staffMemberId: await staffOf('test-reception') })).trimEnd().split('\r\n'),
      ).toHaveLength(2)
    })
  })
})
