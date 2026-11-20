import { HttpService } from '@nestjs/axios'
import { Test, TestingModule } from '@nestjs/testing'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, IncomingHttpHeaders, Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ComgateGateway } from '../../src/apis/comgate/comgate.gateway'
import { ComgateModule } from '../../src/apis/comgate/comgate.module'
import { RunningFakeComgate, startFakeComgate } from '../mocks/fake-comgate/server'
import { FAKE_COMGATE_ACCOUNTS, FakeComgateState, FakeResponse } from '../mocks/fake-comgate/state'

const [ACCOUNT, OTHER] = FAKE_COMGATE_ACCOUNTS
const basic = (merchant: string, secret: string) => `Basic ${Buffer.from(`${merchant}:${secret}`).toString('base64')}`
const AUTH = basic(ACCOUNT.merchant, ACCOUNT.secret)
const CREATE_BODY = {
  test: true,
  price: 40_000,
  curr: 'CZK',
  label: 'Rez. 8d0c9d5e',
  refId: 'ref-1',
  method: 'ALL',
  fullName: 'Test Customer',
  email: 'payer@example.test',
  lang: 'cs',
  country: 'CZ',
  expirationTime: '30m',
  url_paid: 'http://jih.localhost:5173/payments/return',
  url_cancelled: 'http://jih.localhost:5173/payments/return',
  url_pending: 'http://jih.localhost:5173/payments/return',
}

describe('The fake Comgate', () => {
  describe('its state machine', () => {
    let clock = 0
    let fake: FakeComgateState

    beforeEach(() => {
      clock = 1_000_000
      fake = new FakeComgateState('http://page.test', () => clock)
    })

    const call = (method: string, path: string, body?: unknown, authorization: string | null = AUTH): FakeResponse =>
      fake.handle({ method, path: `/v2.0/${path}`, authorization, body })
    const create = (override: object = {}) => call('POST', 'payment.json', { ...CREATE_BODY, ...override })
    const created = (override: object = {}) => String(create(override).body?.transId)
    const refund = (transId: string, amount: number, test = true) =>
      call('POST', 'refund.json', { transId, amount, test })
    const statusOf = (transId: string) => call('GET', `payment/transId/${transId}.json`).body?.status

    it.each([
      ['no header', null],
      ['a wrong secret', basic(ACCOUNT.merchant, 'wrong')],
      ['an unknown merchant', basic('nobody', ACCOUNT.secret)],
      ['no colon', `Basic ${Buffer.from('nocolon').toString('base64')}`],
      ['not Basic', 'Bearer x'],
    ])('refuses Basic auth with %s on every route', (_, authorization) => {
      for (const [method, path] of [
        ['POST', 'payment.json'],
        ['POST', 'refund.json'],
        ['GET', 'method.json'],
        ['GET', 'payment/transId/T.json'],
        ['DELETE', 'payment/transId/T.json'],
      ] as const) {
        expect(call(method, path, CREATE_BODY, authorization)).toEqual({
          status: 401,
          body: { code: 1400, message: 'Unauthorized.' },
        })
      }
    })

    it('answers a create with 201, the code, the id and the page', () => {
      const response = create()
      const transId = String(response.body?.transId)

      expect(response).toEqual({
        status: 201,
        body: { code: 0, message: 'OK', transId, redirect: `http://page.test/pay/${transId}` },
      })
    })

    it.each([
      ['no body', undefined, 1400],
      ['a label of 17', { ...CREATE_BODY, label: 'Rezervace Kurt 12' }, 1400],
      ['an empty label', { ...CREATE_BODY, label: '' }, 1400],
      ['no refId', { ...CREATE_BODY, refId: undefined }, 1400],
      ['no fullName', { ...CREATE_BODY, fullName: undefined }, 1400],
      ['neither e-mail nor phone', { ...CREATE_BODY, email: undefined }, 1400],
      ['an expiry under 30 minutes', { ...CREATE_BODY, expirationTime: '29m' }, 1400],
      ['an expiry over 7 days', { ...CREATE_BODY, expirationTime: '8d' }, 1400],
      ['a bare-number expiry', { ...CREATE_BODY, expirationTime: 30 }, 1400],
      ['an unknown country', { ...CREATE_BODY, country: 'XX' }, 1400],
      ['an unknown currency', { ...CREATE_BODY, curr: 'XXX' }, 1310],
      ['under the 1 CZK minimum', { ...CREATE_BODY, price: 99 }, 1309],
      ['under the 0.10 EUR minimum', { ...CREATE_BODY, curr: 'EUR', price: 9 }, 1309],
      ['over the maximum', { ...CREATE_BODY, price: 100_000_001 }, 1309],
      ['a decimal price', { ...CREATE_BODY, price: 100.5 }, 1309],
      ['a method not allowed', { ...CREATE_BODY, method: 'BITCOIN' }, 1308],
      ['no method', { ...CREATE_BODY, method: undefined }, 1103],
      ['an unsupported language', { ...CREATE_BODY, lang: 'xx' }, 1102],
    ])('refuses a create with %s', (_, body, code) => {
      expect(call('POST', 'payment.json', body)).toMatchObject({ status: 400, body: { code } })
      expect(fake.payments.size).toBe(0)
    })

    it('takes the expiry forms the documentation names', () => {
      expect(create({ expirationTime: '10h' }).status).toBe(201)
      expect(create({ expirationTime: '7d' }).status).toBe(201)
      expect(create({ phone: '+420777112233', email: undefined }).status).toBe(201)
    })

    it('a next create answers 500, once', () => {
      fake.failNextCreate()

      expect(create()).toEqual({ status: 500, body: null })
      expect(create().status).toBe(201)
    })

    it('answers the status in the documented shapes', () => {
      const transId = created()

      expect(call('GET', `payment/transId/${transId}.json`)).toMatchObject({
        status: 200,
        body: { code: 0, test: 'true', price: '40000', curr: 'CZK', refId: 'ref-1', status: 'PENDING', transId },
      })
    })

    it("hides another merchant's payment from status, cancel and refund", () => {
      const transId = created()
      const other = basic(OTHER.merchant, OTHER.secret)

      expect(call('GET', `payment/transId/${transId}.json`, undefined, other).body?.code).toBe(1400)
      expect(call('DELETE', `payment/transId/${transId}.json`, undefined, other).body?.code).toBe(1400)
      expect(call('POST', 'refund.json', { transId, amount: 100, test: true }, other).body?.code).toBe(1400)
      expect(statusOf(transId)).toBe('PENDING')
    })

    it('answers an unknown transaction 1400 by default, and as cancelled with the flag', () => {
      expect(call('GET', 'payment/transId/NOPE.json').body?.code).toBe(1400)
      expect(call('DELETE', 'payment/transId/NOPE.json').body?.code).toBe(1400)

      fake.unknownAsCancelled = true
      expect(call('GET', 'payment/transId/NOPE.json')).toMatchObject({
        status: 200,
        body: { code: 0, message: 'OK', transId: 'NOPE', status: 'CANCELLED', test: 'true', curr: 'CZK' },
      })
      expect(call('DELETE', 'payment/transId/NOPE.json')).toEqual({ status: 200, body: { code: 0, message: 'OK' } })
      // Known to the simulator but another merchant's: still not found, the flag is about lost state only.
      const transId = created()
      const other = basic(OTHER.merchant, OTHER.secret)
      expect(call('GET', `payment/transId/${transId}.json`, undefined, other).body?.code).toBe(1400)
      expect(call('DELETE', `payment/transId/${transId}.json`, undefined, other).body?.code).toBe(1400)
      expect(statusOf(transId)).toBe('PENDING')
    })

    it('a snapshot restores payments, accounts and scenarios into a fresh state', () => {
      const paid = created()
      fake.pay(paid)
      const pending = created()
      fake.setAccount('fake-merchant-3', 'fake-secret-3')
      fake.answerNextRefund('1402')

      const copy = new FakeComgateState('http://page.test', () => clock)
      copy.restore(JSON.parse(JSON.stringify(fake.snapshot())) as ReturnType<FakeComgateState['snapshot']>)

      expect(copy.snapshot()).toEqual(fake.snapshot())
      expect(copy.payments.get(paid)?.status).toBe('PAID')
      expect(copy.payments.get(pending)?.status).toBe('PENDING')
      const third = basic('fake-merchant-3', 'fake-secret-3')
      expect(
        copy.handle({ method: 'GET', path: '/v2.0/method.json', authorization: third, body: undefined }).status,
      ).toBe(200)
    })

    it('moves PENDING to PAID or CANCELLED, and neither is left again by the payer or a cancel', () => {
      const paid = created()
      expect(fake.pay(paid)?.status).toBe('PAID')
      expect(fake.cancelByPayer(paid)).toBeNull()
      expect(fake.pay(paid)).toBeNull()
      expect(call('DELETE', `payment/transId/${paid}.json`).body?.code).toBe(1400)

      const cancelled = created()
      expect(call('DELETE', `payment/transId/${cancelled}.json`).body?.code).toBe(0)
      expect(statusOf(cancelled)).toBe('CANCELLED')
      expect(fake.pay(cancelled)).toBeNull()
    })

    it('late money turns a cancelled payment paid, and only a cancelled one', () => {
      const pending = created()
      expect(fake.payLate(pending)).toBeNull()

      fake.cancelByPayer(pending)
      expect(fake.payLate(pending)?.status).toBe('PAID')
    })

    it('expires a payment at its expirationTime, and hands it out once for a push', () => {
      const transId = created({ expirationTime: '30m' })

      clock += 30 * 60_000 - 1
      expect(statusOf(transId)).toBe('PENDING')
      expect(fake.takeExpired()).toEqual([])

      clock += 1
      expect(statusOf(transId)).toBe('CANCELLED')
      expect(fake.takeExpired().map((payment) => payment.transId)).toEqual([transId])
      expect(fake.takeExpired()).toEqual([])
      expect(fake.pay(transId)).toBeNull()
    })

    it('redirects to the paid URL only within an hour of creation', () => {
      const payment = fake.pay(created())
      if (!payment) throw new Error('No payment.')

      clock += 60 * 60_000
      expect(fake.returnUrlOf(payment)).toBe(CREATE_BODY.url_paid)

      clock += 1
      expect(fake.returnUrlOf(payment)).toBeNull()
    })

    it('1401 on a cancelled payment, 1400 on a pending one', () => {
      const transId = created()
      expect(refund(transId, 100).body?.code).toBe(1400)

      fake.cancelByPayer(transId)
      expect(refund(transId, 100).body?.code).toBe(1401)
    })

    it('1402 above the payment, and the partial limit holds across two refunds', () => {
      const transId = created()
      fake.pay(transId)

      expect(refund(transId, 40_001).body?.code).toBe(1402)
      expect(refund(transId, 30_000)).toEqual({ status: 200, body: { code: 0, message: 'OK' } })
      expect(refund(transId, 10_001).body?.code).toBe(1402)
      expect(refund(transId, 10_000).body?.code).toBe(0)
      expect(refund(transId, 1).body?.code).toBe(1402)
      expect(fake.payments.get(transId)?.refunds.map((one) => one.amount)).toEqual([30_000, 10_000])
    })

    it('a test payment takes only a test refund, and the other way round', () => {
      const test = created()
      fake.pay(test)
      expect(refund(test, 100, false).body?.code).toBe(1400)

      const live = created({ test: false })
      fake.pay(live)
      expect(refund(live, 100, true).body?.code).toBe(1400)
      expect(refund(live, 100, false).body?.code).toBe(0)
    })

    it.each([0, -1, 1.5, '100'])('refuses the refund amount %s', (amount) => {
      const transId = created()
      fake.pay(transId)

      expect(call('POST', 'refund.json', { transId, amount, test: true }).body?.code).toBe(1400)
    })

    it('a next refund plays 1402 or an executed 1500, once', () => {
      const transId = created()
      fake.pay(transId)

      fake.answerNextRefund('1402')
      expect(refund(transId, 100).body?.code).toBe(1402)
      expect(fake.payments.get(transId)?.refunds).toEqual([])

      fake.answerNextRefund('unknown')
      expect(refund(transId, 100)).toMatchObject({ status: 500, body: { code: 1500 } })
      expect(fake.payments.get(transId)?.refunds).toMatchObject([{ amount: 100, answeredUnknown: true }])

      expect(refund(transId, 100).body?.code).toBe(0)
    })

    it('a rotated secret replaces the old one, and the notification carries the new one', () => {
      const transId = created()
      fake.setAccount(ACCOUNT.merchant, 'rotated')

      expect(call('GET', 'method.json').status).toBe(401)
      expect(call('GET', 'method.json', undefined, basic(ACCOUNT.merchant, 'rotated')).status).toBe(200)
      const payment = fake.pay(transId)
      if (!payment) throw new Error('No payment.')
      expect(fake.notificationOf(payment).secret).toBe('rotated')
    })

    it('reset forgets payments, scenarios and rotations', () => {
      created()
      fake.failNextCreate()
      fake.setAccount(ACCOUNT.merchant, 'rotated')

      fake.reset()

      expect(fake.payments.size).toBe(0)
      expect(create().status).toBe(201)
    })
  })

  describe('its HTTP server', () => {
    interface Received {
      host: IncomingHttpHeaders['host']
      contentType: IncomingHttpHeaders['content-type']
      body: string
    }

    let shop: Server
    let received: Received[]
    /** What the notify route answers, in order; 200 once they run out. */
    let shopAnswers: number[]
    let fake: RunningFakeComgate
    let moduleRef: TestingModule
    let gateway: ComgateGateway
    let origin: string

    const CREDENTIALS = { merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret, testMode: true }
    const REQUEST = {
      amountMinor: 40_000,
      currency: 'CZK',
      reference: 'ref-1',
      label: 'Rez. 8d0c9d5e',
      payerName: 'Test Customer',
      payerEmail: 'payer@example.test',
      payerPhone: null,
      language: 'cs',
      country: 'CZ',
      channel: 'all',
      expiresInMinutes: 30,
      returnUrl: 'http://jih.localhost:5173/payments/return',
    } as const

    beforeAll(async () => {
      shop = createServer((req, res) => {
        const chunks: Buffer[] = []
        req.on('data', (chunk: Buffer) => chunks.push(chunk))
        req.on('end', () => {
          received.push({
            host: req.headers.host,
            contentType: req.headers['content-type'],
            body: Buffer.concat(chunks).toString('utf8'),
          })
          res.writeHead(shopAnswers.shift() ?? 200)
          res.end()
        })
      })
      await new Promise<void>((resolve) => shop.listen(0, '127.0.0.1', resolve))
      const notifyPort = (shop.address() as AddressInfo).port
      fake = await startFakeComgate({ port: 0, notifyUrl: `http://127.0.0.1:${String(notifyPort)}/api/notify` })
      origin = `http://127.0.0.1:${String(fake.port)}`

      moduleRef = await Test.createTestingModule({ imports: [ComgateModule] }).compile()
      gateway = moduleRef.get(ComgateGateway, { strict: false })
      moduleRef.get(HttpService, { strict: false }).axiosRef.defaults.baseURL = `${origin}/v2.0`
    })

    afterAll(async () => {
      await moduleRef.close()
      await fake.close()
      await new Promise((resolve) => shop.close(resolve))
    })

    beforeEach(async () => {
      received = []
      shopAnswers = []
      await fetch(`${origin}/__control/reset`, { method: 'POST' })
    })

    const control = (path: string) => fetch(`${origin}/__control/${path}`, { method: 'POST' })
    const pressOnPage = (transId: string, button: 'paid' | 'cancelled') =>
      fetch(`${origin}/pay/${transId}/${button}`, { method: 'POST', redirect: 'manual' })

    it('the real adapter drives it end to end: verify, create, the page, a JSON push, status, refund', async () => {
      expect(await gateway.verify(CREDENTIALS)).toMatchObject({ ok: true })
      expect(await gateway.verify({ ...CREDENTIALS, secret: 'wrong' })).toEqual({ ok: false, methods: [] })

      const { transactionId, redirectUrl } = await gateway.create(CREDENTIALS, REQUEST)
      expect(redirectUrl).toBe(`${origin}/pay/${transactionId}`)

      const page = await fetch(redirectUrl)
      const html = await page.text()
      expect(page.status).toBe(200)
      expect(html).toContain('>Simulovat zaplacení 400,00 Kč</button>')
      expect(html).toContain('>Zrušit platbu</button>')
      expect(html).toContain('TESTOVACÍ PLATBA — žádné skutečné peníze. Toto je ukázková platební brána BookTheSport.')
      expect(html).toContain(`action="/pay/${transactionId}/paid"`)
      expect(html).toContain(`action="/pay/${transactionId}/cancelled"`)
      // A generic gateway: never a real one's name.
      expect(html.toLowerCase()).not.toContain('comgate')

      const paid = await pressOnPage(transactionId, 'paid')
      expect(paid.status).toBe(303)
      expect(paid.headers.get('location')).toBe(REQUEST.returnUrl)
      await fake.settled()

      // The centre's Host on a loopback connection (design §13.18), JSON under REST v2.0.
      expect(received).toHaveLength(1)
      expect(received[0]).toMatchObject({ host: 'jih.localhost:5173', contentType: 'application/json' })
      expect(gateway.parseNotification(JSON.parse(received[0]?.body ?? '') as unknown)).toEqual({
        merchantId: ACCOUNT.merchant,
        transactionId,
        status: 'PAID',
        secret: ACCOUNT.secret,
        testMode: true,
      })

      expect(await gateway.status(CREDENTIALS, transactionId)).toMatchObject({ status: 'paid', amountMinor: 40_000 })
      expect(await gateway.cancel(CREDENTIALS, transactionId)).toBe('not_cancellable')
      const refund = { transactionId, amountMinor: 30_000, reference: 'ref-1' }
      expect(await gateway.refund(CREDENTIALS, refund)).toBe('accepted')
      expect(await gateway.refund(CREDENTIALS, refund)).toBe('refused')
    })

    it('"Zrušit" cancels, pushes and returns; on a final payment the buttons only send the payer back', async () => {
      const { transactionId } = await gateway.create(CREDENTIALS, REQUEST)

      expect((await pressOnPage(transactionId, 'cancelled')).status).toBe(303)
      await fake.settled()

      expect(JSON.parse(received[0]?.body ?? '')).toMatchObject({ status: 'CANCELLED', transId: transactionId })
      expect((await gateway.status(CREDENTIALS, transactionId)).status).toBe('cancelled')
      const again = await pressOnPage(transactionId, 'paid')
      expect(again.status).toBe(303)
      expect(again.headers.get('location')).toBe(REQUEST.returnUrl)
      expect((await gateway.status(CREDENTIALS, transactionId)).status).toBe('cancelled')
      expect(received).toHaveLength(1)
    })

    it("a finished payment's page sends the payer back to the shop, never a dead end", async () => {
      const paid = await gateway.create(CREDENTIALS, { ...REQUEST, returnUrl: 'http://jih.localhost:5173/paid' })
      await pressOnPage(paid.transactionId, 'paid')
      const cancelled = await gateway.create(CREDENTIALS, REQUEST)
      await pressOnPage(cancelled.transactionId, 'cancelled')
      await fake.settled()

      for (const [transactionId, location] of [
        [paid.transactionId, 'http://jih.localhost:5173/paid'],
        [cancelled.transactionId, REQUEST.returnUrl],
      ] as const) {
        const reopened = await fetch(`${origin}/pay/${transactionId}`, { redirect: 'manual' })
        expect(reopened.status).toBe(303)
        expect(reopened.headers.get('location')).toBe(location)
      }
      expect(received).toHaveLength(2)

      const unknown = await fetch(`${origin}/pay/NOPE`)
      expect(unknown.status).toBe(404)
      expect(await unknown.text()).toContain('Platba nenalezena')
    })

    describe('across a restart', () => {
      const apiOf = (running: RunningFakeComgate) => {
        moduleRef.get(HttpService, { strict: false }).axiosRef.defaults.baseURL =
          `http://127.0.0.1:${String(running.port)}/v2.0`
      }
      const start = (options: { stateFile?: string; unknownAsCancelled?: boolean } = {}) =>
        startFakeComgate({ port: 0, notifyUrl: `${origin}/none`, ...options })
      let dir: string

      beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'fake-comgate-'))
      })

      afterEach(() => {
        moduleRef.get(HttpService, { strict: false }).axiosRef.defaults.baseURL = `${origin}/v2.0`
        rmSync(dir, { recursive: true, force: true })
      })

      it('FAKE_COMGATE_STATE_FILE: payments and their outcomes survive a restart', async () => {
        const stateFile = join(dir, 'state.json')
        const first = await start({ stateFile })
        apiOf(first)
        const pending = await gateway.create(CREDENTIALS, REQUEST)
        const paid = await gateway.create(CREDENTIALS, REQUEST)
        await fetch(`http://127.0.0.1:${String(first.port)}/pay/${paid.transactionId}/paid`, {
          method: 'POST',
          redirect: 'manual',
        })
        await first.close()
        expect(existsSync(stateFile)).toBe(true)

        const second = await start({ stateFile })
        apiOf(second)
        expect((await gateway.status(CREDENTIALS, pending.transactionId)).status).toBe('pending')
        expect((await gateway.status(CREDENTIALS, paid.transactionId)).status).toBe('paid')
        expect(await gateway.cancel(CREDENTIALS, pending.transactionId)).toBe('cancelled')
        await second.close()

        const third = await start({ stateFile })
        expect(third.state.payments.get(pending.transactionId)?.status).toBe('CANCELLED')
        await third.close()
      })

      it('without the file a restart forgets; FAKE_COMGATE_UNKNOWN_AS_CANCELLED ends the orphan', async () => {
        const { transactionId } = await gateway.create(CREDENTIALS, REQUEST)
        const plain = await start()
        const lenient = await start({ unknownAsCancelled: true })
        try {
          apiOf(plain)
          await expect(gateway.status(CREDENTIALS, transactionId)).rejects.toThrow()
          expect(await gateway.cancel(CREDENTIALS, transactionId)).toBe('not_cancellable')

          apiOf(lenient)
          expect(await gateway.status(CREDENTIALS, transactionId)).toMatchObject({
            status: 'cancelled',
            testMode: true,
          })
          expect(await gateway.cancel(CREDENTIALS, transactionId)).toBe('cancelled')
        } finally {
          await plain.close()
          await lenient.close()
        }
      })
    })

    it('escapes what the shop sent into the page', async () => {
      const { redirectUrl } = await gateway.create(CREDENTIALS, { ...REQUEST, label: '<script>x</script>' })

      expect(await (await fetch(redirectUrl)).text()).not.toContain('<script>')
    })

    it('scenarios: drop a push, deliver twice, form encoding, deliver again', async () => {
      const dropped = await gateway.create(CREDENTIALS, REQUEST)
      await control('next-push?drop=true')
      await pressOnPage(dropped.transactionId, 'paid')
      await fake.settled()
      expect(received).toEqual([])

      await control(`notify/${dropped.transactionId}?times=2`)
      await fake.settled()
      expect(received).toHaveLength(2)

      received.length = 0
      const twice = await gateway.create(CREDENTIALS, REQUEST)
      await control('next-push?times=2&format=form')
      await pressOnPage(twice.transactionId, 'paid')
      await fake.settled()
      expect(received).toHaveLength(2)
      expect(received[0]?.contentType).toBe('application/x-www-form-urlencoded')
      expect(gateway.parseNotification(received[0]?.body)).toMatchObject({
        transactionId: twice.transactionId,
        status: 'PAID',
      })
    })

    it('scenario: delay a push past the return', async () => {
      const { transactionId } = await gateway.create(CREDENTIALS, REQUEST)
      await control('next-push?delayMs=100')

      await pressOnPage(transactionId, 'paid')
      expect(received).toEqual([])

      await fake.settled()
      expect(received).toHaveLength(1)
    })

    it('retries a push on a non-2xx, and records the attempts', async () => {
      const { transactionId } = await gateway.create(CREDENTIALS, REQUEST)
      shopAnswers = [503]

      await pressOnPage(transactionId, 'paid')
      await fake.settled()

      expect(received).toHaveLength(2)
      const view = (await (await fetch(`${origin}/__control/payments/${transactionId}`)).json()) as {
        status: string
        pushes: { attempt: number; httpStatus: number }[]
      }
      expect(view.status).toBe('PAID')
      expect(view.pushes).toMatchObject([
        { attempt: 1, httpStatus: 503 },
        { attempt: 2, httpStatus: 200 },
      ])
    })

    it('scenarios: next create 500, next refund unknown and 1402, late money, a rotated secret', async () => {
      await control('next-create?mode=500')
      await expect(gateway.create(CREDENTIALS, REQUEST)).rejects.toThrow('HTTP 500')

      const { transactionId } = await gateway.create(CREDENTIALS, REQUEST)
      await gateway.cancel(CREDENTIALS, transactionId)
      expect((await control(`pay/${transactionId}`)).status).toBe(200)
      await fake.settled()
      expect((await gateway.status(CREDENTIALS, transactionId)).status).toBe('paid')

      const refund = { transactionId, amountMinor: 100, reference: 'ref-1' }
      await control('next-refund?mode=unknown')
      expect(await gateway.refund(CREDENTIALS, refund)).toBe('unknown')
      await control('next-refund?mode=1402')
      expect(await gateway.refund(CREDENTIALS, refund)).toBe('refused')

      await control(`accounts?merchant=${ACCOUNT.merchant}&secret=rotated`)
      expect(await gateway.verify(CREDENTIALS)).toMatchObject({ ok: false })
      expect(await gateway.verify({ ...CREDENTIALS, secret: 'rotated' })).toMatchObject({ ok: true })
    })

    it('expire ends a payment and pushes it; notify refuses a payment still pending', async () => {
      const { transactionId } = await gateway.create(CREDENTIALS, REQUEST)
      expect((await control(`notify/${transactionId}`)).status).toBe(409)

      expect((await control(`expire/${transactionId}`)).status).toBe(200)
      await fake.settled()

      expect(JSON.parse(received[0]?.body ?? '')).toMatchObject({ status: 'CANCELLED' })
      expect((await control(`expire/${transactionId}`)).status).toBe(409)
      expect((await control('expire/NOPE')).status).toBe(404)
    })
  })
})
