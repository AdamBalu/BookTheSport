import { HttpService } from '@nestjs/axios'
import { Test, TestingModule } from '@nestjs/testing'
import { delay, http, HttpResponse } from 'msw'

import { ComgateError } from '../../src/apis/comgate/comgate.errors'
import { ComgateGateway } from '../../src/apis/comgate/comgate.gateway'
import { ComgateModule } from '../../src/apis/comgate/comgate.module'
import { GatewayCredentials, PAYMENT_GATEWAYS, PaymentGateway } from '../../src/payments/gateway/payment-gateway.port'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { server } from '../mocks/server'

const API = 'http://comgate.bookthesport.test/v2.0'
/** A port nothing listens on, on the passed-through loopback. */
const CLOSED_PORT_API = 'http://127.0.0.1:9/v2.0'
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const TEST_CREDENTIALS: GatewayCredentials = { merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret, testMode: true }
const LIVE_CREDENTIALS: GatewayCredentials = { ...TEST_CREDENTIALS, testMode: false }
const WRONG_CREDENTIALS: GatewayCredentials = { ...TEST_CREDENTIALS, secret: 'wrong-secret' }

const PAYMENT_ID = '8d0c9d5e-3f0a-4f65-9a44-0f5a1d7b2c11'
const REQUEST: Parameters<PaymentGateway['create']>[1] = {
  amountMinor: 40_000,
  currency: 'CZK',
  reference: PAYMENT_ID,
  label: 'Rez. 8d0c9d5e',
  payerName: 'Test Customer',
  payerEmail: 'payer@example.test',
  payerPhone: null,
  language: 'cs',
  country: 'CZ',
  channel: 'all',
  expiresInMinutes: 30,
  returnUrl: 'http://jih.localhost:5173/payments/return',
}

/** Every documented non-zero `code` of a create (apidoc.comgate.cz/en/api/rest). */
const CREATE_CODES = [
  1100, 1102, 1103, 1104, 1107, 1200, 1301, 1303, 1304, 1305, 1306, 1308, 1309, 1310, 1311, 1316, 1317, 1319, 1399,
  1400, 1500,
]

const answering = (method: 'get' | 'post' | 'delete', path: string, status: number, body: object | null) => {
  server.use(
    http[method](`${API}${path}`, () =>
      body === null ? new HttpResponse(null, { status }) : HttpResponse.json(body, { status }),
    ),
  )
}

/** Rejects with a ComgateError, and nothing of the credentials or the payer in it, whatever it's made of. */
const expectComgateError = async (call: Promise<unknown>, expected: Partial<ComgateError>) => {
  const err: unknown = await call.then(
    () => null,
    (reason: unknown) => reason,
  )
  expect(err).toBeInstanceOf(ComgateError)
  expect(err).toMatchObject(expected)
  const dumped = `${String(err)} ${JSON.stringify(err)} ${(err as Error).stack ?? ''}`
  for (const leak of [ACCOUNT.secret, ACCOUNT.merchant, 'payer@example.test', 'Authorization']) {
    expect(dumped).not.toContain(leak)
  }
}

describe('ComgateGateway', () => {
  let moduleRef: TestingModule
  let gateway: ComgateGateway
  let axios: HttpService['axiosRef']

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [ComgateModule] }).compile()
    gateway = moduleRef.get(ComgateGateway, { strict: false })
    axios = moduleRef.get(HttpService, { strict: false }).axiosRef
  })

  afterAll(async () => {
    await moduleRef.close()
  })

  beforeEach(() => {
    comgateFake.reset()
    axios.defaults.baseURL = API
  })

  const createPaid = async (credentials = TEST_CREDENTIALS, amountMinor = REQUEST.amountMinor) => {
    const { transactionId } = await gateway.create(credentials, { ...REQUEST, amountMinor })
    comgateFake.pay(transactionId)
    return transactionId
  }

  it('fills the record behind the port', () => {
    const gateways: Pick<Record<symbol, Partial<Record<string, PaymentGateway>>>, typeof PAYMENT_GATEWAYS> = {
      [PAYMENT_GATEWAYS]: { [gateway.provider]: gateway },
    }
    expect(gateways[PAYMENT_GATEWAYS].comgate).toBe(gateway)
  })

  describe('create', () => {
    it('posts the documented fields with Basic auth and returns the id and the redirect', async () => {
      const created = await gateway.create(TEST_CREDENTIALS, REQUEST)

      const [request] = comgateFake.requests
      expect(request).toEqual({
        method: 'POST',
        path: '/v2.0/payment.json',
        // base64 of merchant:secret
        authorization: `Basic ${Buffer.from(`${ACCOUNT.merchant}:${ACCOUNT.secret}`).toString('base64')}`,
        accept: 'application/json',
        body: {
          test: true,
          price: 40_000,
          curr: 'CZK',
          label: 'Rez. 8d0c9d5e',
          refId: PAYMENT_ID,
          method: 'ALL',
          fullName: 'Test Customer',
          email: 'payer@example.test',
          country: 'CZ',
          lang: 'cs',
          expirationTime: '30m',
          dynamicExpiration: false,
          url_paid: REQUEST.returnUrl,
          url_cancelled: REQUEST.returnUrl,
          url_pending: REQUEST.returnUrl,
        },
      })
      expect(created).toEqual({
        transactionId: expect.stringMatching(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/),
        redirectUrl: `http://fake-comgate-page.bookthesport.test/pay/${created.transactionId}`,
      })
    })

    it('sends `test: false` on a live account, and a phone in place of an e-mail', async () => {
      await gateway.create(LIVE_CREDENTIALS, { ...REQUEST, payerEmail: null, payerPhone: '+420777112233' })

      const { body } = comgateFake.requests[0] ?? {}
      expect(body).toMatchObject({ test: false, phone: '+420777112233' })
      expect(body).not.toHaveProperty('email')
    })

    it.each([
      ['Rez. 8d0c9d5e', 'Rez. 8d0c9d5e'],
      ['Dluh 8d0c9d5e', 'Dluh 8d0c9d5e'],
      // Design §13.20: 17 characters would be a create refused at the worst moment.
      ['Rezervace Kurt 12', 'Rezervace Kurt 1'],
    ])('keeps the label %s within 16 characters, which the gateway takes', async (label, sent) => {
      await expect(gateway.create(TEST_CREDENTIALS, { ...REQUEST, label })).resolves.toBeDefined()

      expect(comgateFake.requests[0]?.body).toMatchObject({ label: sent })
      expect(sent.length).toBeLessThanOrEqual(16)
    })

    it.each([
      ['all', 'ALL'],
      ['apple_pay', 'APPLEPAY_REDIRECT'],
      ['google_pay', 'GOOGLEPAY_REDIRECT'],
    ] as const)('maps the %s channel to the %s method', async (channel, method) => {
      await gateway.create(TEST_CREDENTIALS, { ...REQUEST, channel })

      expect(comgateFake.requests[0]?.body).toMatchObject({ method })
    })

    it.each(CREATE_CODES)('rejects on the documented code %i', async (code) => {
      answering('post', '/payment.json', 400, { code, message: `secret ${ACCOUNT.secret} echoed` })

      await expectComgateError(gateway.create(TEST_CREDENTIALS, REQUEST), { code, httpStatus: 400 })
    })

    it('rejects a code 0 with no id or redirect, a 500 and a body that is not JSON', async () => {
      answering('post', '/payment.json', 201, { code: 0, message: 'OK' })
      await expectComgateError(gateway.create(TEST_CREDENTIALS, REQUEST), { code: 0, httpStatus: 201 })

      comgateFake.failNextCreate()
      server.resetHandlers()
      await expectComgateError(gateway.create(TEST_CREDENTIALS, REQUEST), { code: null, httpStatus: 500 })

      server.use(http.post(`${API}/payment.json`, () => new HttpResponse('<html>Bad gateway</html>', { status: 502 })))
      await expectComgateError(gateway.create(TEST_CREDENTIALS, REQUEST), { code: null, httpStatus: 502 })
    })

    it('rejects on a connection refused, with no trace of the request', async () => {
      axios.defaults.baseURL = CLOSED_PORT_API

      await expectComgateError(gateway.create(TEST_CREDENTIALS, REQUEST), { code: null, transport: 'ECONNREFUSED' })
    })

    it('never follows a redirect, which could carry the Basic credentials away', async () => {
      const elsewhere = jest.fn(() => HttpResponse.json({ code: 0, transId: 'X', redirect: 'http://x' }))
      server.use(
        http.post(
          `${API}/payment.json`,
          () => new HttpResponse(null, { status: 307, headers: { Location: 'http://evil.test/' } }),
        ),
        http.post('http://evil.test/', elsewhere),
      )

      await expectComgateError(gateway.create(TEST_CREDENTIALS, REQUEST), { httpStatus: 307 })
      expect(elsewhere).not.toHaveBeenCalled()
    })
  })

  describe('status', () => {
    it('reads the documented string fields of pending, paid and cancelled', async () => {
      const { transactionId } = await gateway.create(TEST_CREDENTIALS, REQUEST)
      const pending = { amountMinor: 40_000, currency: 'CZK', reference: PAYMENT_ID, testMode: true }
      expect(await gateway.status(TEST_CREDENTIALS, transactionId)).toEqual({ ...pending, status: 'pending' })
      expect(comgateFake.requests.at(-1)).toMatchObject({
        method: 'GET',
        path: `/v2.0/payment/transId/${transactionId}.json`,
      })

      comgateFake.pay(transactionId)
      expect(await gateway.status(TEST_CREDENTIALS, transactionId)).toEqual({ ...pending, status: 'paid' })

      const live = await gateway.create(LIVE_CREDENTIALS, REQUEST)
      await gateway.cancel(LIVE_CREDENTIALS, live.transactionId)
      expect(await gateway.status(LIVE_CREDENTIALS, live.transactionId)).toEqual({
        ...pending,
        status: 'cancelled',
        testMode: false,
      })
    })

    it('treats AUTHORIZED as no result yet: v1 asks for no preauth', async () => {
      answering('get', '/payment/transId/T.json', 200, {
        code: 0,
        status: 'AUTHORIZED',
        test: 'false',
        price: '100',
        curr: 'EUR',
        refId: 'R',
      })

      expect(await gateway.status(TEST_CREDENTIALS, 'T')).toEqual({
        status: 'pending',
        amountMinor: 100,
        currency: 'EUR',
        reference: 'R',
        testMode: false,
      })
    })

    it.each([1100, 1200, 1400, 1500])('rejects on the documented code %i', async (code) => {
      answering('get', '/payment/transId/T.json', 200, { code, message: 'No.' })

      await expectComgateError(gateway.status(TEST_CREDENTIALS, 'T'), { code })
    })

    it.each([
      ['the status', { status: undefined }],
      ['an undocumented status', { status: 'constructor' }],
      ['the price', { price: undefined }],
      ['a price with decimals', { price: '10.50' }],
      ['the currency', { curr: 'PLN' }],
      ['the reference', { refId: undefined }],
      ['the test flag', { test: undefined }],
    ])('never confirms a payment on an answer short of %s', async (_, override) => {
      const paid = { code: 0, status: 'PAID', test: 'false', price: '100', curr: 'CZK', refId: 'R' }
      answering('get', '/payment/transId/T.json', 200, { ...paid, ...override })

      await expectComgateError(gateway.status(TEST_CREDENTIALS, 'T'), { code: 0 })
    })

    it("refuses another merchant's payment", async () => {
      const [, other] = FAKE_COMGATE_ACCOUNTS
      const transactionId = await createPaid()

      await expectComgateError(
        gateway.status({ merchantId: other.merchant, secret: other.secret, testMode: true }, transactionId),
        { code: 1400 },
      )
    })
  })

  describe('cancel', () => {
    it('cancels a pending payment, and says so when it no longer can', async () => {
      const { transactionId } = await gateway.create(TEST_CREDENTIALS, REQUEST)

      expect(await gateway.cancel(TEST_CREDENTIALS, transactionId)).toBe('cancelled')
      expect(comgateFake.requests.at(-1)).toMatchObject({
        method: 'DELETE',
        path: `/v2.0/payment/transId/${transactionId}.json`,
      })
      expect(await gateway.cancel(TEST_CREDENTIALS, transactionId)).toBe('not_cancellable')

      expect(await gateway.cancel(TEST_CREDENTIALS, await createPaid())).toBe('not_cancellable')
    })

    it('rejects on anything else, a 403 included', async () => {
      answering('delete', '/payment/transId/T.json', 403, null)
      await expectComgateError(gateway.cancel(TEST_CREDENTIALS, 'T'), { httpStatus: 403 })

      answering('delete', '/payment/transId/T.json', 200, { code: 1500 })
      await expectComgateError(gateway.cancel(TEST_CREDENTIALS, 'T'), { code: 1500 })
    })
  })

  describe('refund', () => {
    const refund = (transactionId = 'T', credentials = TEST_CREDENTIALS, amountMinor = 10_000) =>
      gateway.refund(credentials, { transactionId, amountMinor, reference: PAYMENT_ID })

    it('posts the documented fields; code 0 is accepted', async () => {
      const transactionId = await createPaid()

      expect(await refund(transactionId)).toBe('accepted')

      expect(comgateFake.requests.at(-1)).toMatchObject({
        method: 'POST',
        path: '/v2.0/refund.json',
        body: { test: true, transId: transactionId, amount: 10_000, refId: PAYMENT_ID },
      })
    })

    it('a test mode mismatch answers 1400, so it reads as turned away and nothing moves', async () => {
      const transactionId = await createPaid()

      expect(await refund(transactionId, LIVE_CREDENTIALS)).toBe('turned_away')
      expect(comgateFake.payments.get(transactionId)?.refunds).toEqual([])
    })

    it.each([1401, 1402])('the documented code %i is refused', async (code) => {
      answering('post', '/refund.json', 200, { code, message: 'No.' })

      expect(await refund()).toBe('refused')
    })

    it('the code 1400 says nothing about the refund: turned away', async () => {
      answering('post', '/refund.json', 200, { code: 1400, message: 'No.' })

      expect(await refund()).toBe('turned_away')
    })

    it.each([1100, 1200, 1500, 1399])('the code %i proves nothing: unknown', async (code) => {
      answering('post', '/refund.json', 200, { code, message: 'Hm.' })

      expect(await refund()).toBe('unknown')
    })

    it.each([
      ['a 500 with no code', 500, null],
      ['a 502 that is not JSON', 502, { html: true }],
      ['a documented 204', 204, null],
      ['a redirect', 302, null],
    ])('%s is unknown', async (_, status, body) => {
      answering('post', '/refund.json', status, body)

      expect(await refund()).toBe('unknown')
    })

    it.each([
      ['a wrong secret or an address off the whitelist', 401],
      ['the documented 403', 403],
    ])('%s is turned away, whatever its body says', async (_, status) => {
      answering('post', '/refund.json', status, null)
      expect(await refund()).toBe('turned_away')

      answering('post', '/refund.json', status, { code: 1500 })
      expect(await refund()).toBe('turned_away')
    })

    it('any other 4xx with no code is refused', async () => {
      answering('post', '/refund.json', 400, null)

      expect(await refund()).toBe('refused')
    })

    it('a wrong secret on the fake is turned away', async () => {
      const transactionId = await createPaid()

      expect(await refund(transactionId, WRONG_CREDENTIALS)).toBe('turned_away')
    })

    it('a connection refused is not_sent', async () => {
      axios.defaults.baseURL = CLOSED_PORT_API

      expect(await refund()).toBe('not_sent')
    })

    it('a connection dropped mid-request proves nothing: unknown', async () => {
      server.use(http.post(`${API}/refund.json`, () => HttpResponse.error()))

      expect(await refund()).toBe('unknown')
    })

    it('is never retried by the adapter, on the executed unknown the fake plays either', async () => {
      const transactionId = await createPaid()
      comgateFake.answerNextRefund('unknown')
      const before = comgateFake.requests.length

      expect(await refund(transactionId)).toBe('unknown')

      expect(comgateFake.requests.length).toBe(before + 1)
      expect(comgateFake.payments.get(transactionId)?.refunds).toEqual([
        { amount: 10_000, refId: PAYMENT_ID, test: true, answeredUnknown: true },
      ])
    })
  })

  describe('timeouts', () => {
    /** The timeout each call really asks axios for; `shortenTo` then makes it fire without waiting 10 or 20 s. */
    const capturingTimeouts = (shortenTo?: number) => {
      const seen: (number | undefined)[] = []
      const id = axios.interceptors.request.use((config) => {
        seen.push(config.timeout)
        if (shortenTo !== undefined) config.timeout = shortenTo
        return config
      })
      return {
        seen,
        stop: () => {
          axios.interceptors.request.eject(id)
        },
      }
    }

    it('asks 10 s of everything and 20 s of a refund', async () => {
      const timeouts = capturingTimeouts()
      const { transactionId } = await gateway.create(TEST_CREDENTIALS, REQUEST)
      await gateway.status(TEST_CREDENTIALS, transactionId)
      await gateway.cancel(TEST_CREDENTIALS, transactionId)
      await gateway.verify(TEST_CREDENTIALS)
      await gateway.refund(TEST_CREDENTIALS, { transactionId, amountMinor: 100, reference: 'R' })
      timeouts.stop()

      expect(timeouts.seen).toEqual([10_000, 10_000, 10_000, 10_000, 20_000])
    })

    it('a timed-out refund is unknown; any other timed-out call rejects', async () => {
      const slow = http.all(`${API}/*`, async () => {
        await delay(1_000)
        return HttpResponse.json({ code: 0 })
      })
      server.use(slow)
      const timeouts = capturingTimeouts(50)

      await expect(
        gateway.refund(TEST_CREDENTIALS, { transactionId: 'T', amountMinor: 100, reference: 'R' }),
      ).resolves.toBe('unknown')
      await expectComgateError(gateway.status(TEST_CREDENTIALS, 'T'), { transport: 'ECONNABORTED' })
      timeouts.stop()
    })
  })

  describe('verify', () => {
    it('answers the method ids of the merchant', async () => {
      expect(await gateway.verify(TEST_CREDENTIALS)).toEqual({
        ok: true,
        methods: ['CARD_CZ_COMGATE', 'BANK_CZ_CS_P', 'APPLEPAY_REDIRECT', 'GOOGLEPAY_REDIRECT'],
      })
    })

    it('a wrong secret is not ok', async () => {
      expect(await gateway.verify(WRONG_CREDENTIALS)).toEqual({ ok: false, methods: [] })
    })

    it('a rotated secret stops working at once', async () => {
      comgateFake.setAccount(ACCOUNT.merchant, 'rotated-secret')

      expect(await gateway.verify(TEST_CREDENTIALS)).toEqual({ ok: false, methods: [] })
      expect(await gateway.verify({ ...TEST_CREDENTIALS, secret: 'rotated-secret' })).toMatchObject({ ok: true })
    })

    it('rejects when the answer says nothing about the credentials: a 500, an odd body, no connection', async () => {
      answering('get', '/method.json', 500, null)
      await expectComgateError(gateway.verify(TEST_CREDENTIALS), { httpStatus: 500 })

      answering('get', '/method.json', 200, { code: 0 })
      await expectComgateError(gateway.verify(TEST_CREDENTIALS), { httpStatus: 200 })

      server.resetHandlers()
      axios.defaults.baseURL = CLOSED_PORT_API
      await expectComgateError(gateway.verify(TEST_CREDENTIALS), { transport: 'ECONNREFUSED' })
    })
  })

  describe('parseNotification', () => {
    const notification = async () => {
      const payment = comgateFake.payments.get(await createPaid())
      if (!payment) throw new Error('No payment.')
      return { fields: comgateFake.notificationOf(payment), transId: payment.transId }
    }
    const expected = (transactionId: string) => ({
      merchantId: ACCOUNT.merchant,
      transactionId,
      status: 'PAID',
      secret: ACCOUNT.secret,
      testMode: true,
    })

    it('reads a JSON push with every documented optional field and an extra one', async () => {
      const { fields, transId } = await notification()
      expect(Object.keys(fields)).toEqual(
        expect.arrayContaining([
          'full_name',
          'payer_acc',
          'billing_addr_city',
          'threeDSApplied',
          'undocumentedFutureField',
        ]),
      )

      expect(gateway.parseNotification(fields)).toEqual(expected(transId))
      expect(gateway.parseNotification({ ...fields, test: true })).toEqual(expected(transId))
    })

    it('reads the same push form-encoded, raw or through the body parser', async () => {
      const { fields, transId } = await notification()

      expect(gateway.parseNotification(new URLSearchParams(fields).toString())).toEqual(expected(transId))
      expect(gateway.parseNotification({ ...fields })).toEqual(expected(transId))
    })

    it('a push without a readable test flag still parses: only the status answer decides', async () => {
      const { fields, transId } = await notification()
      const { test: _test, ...rest } = fields

      expect(gateway.parseNotification(rest)).toEqual({ ...expected(transId), testMode: false })
    })

    it.each([
      ['nothing', undefined],
      ['null', null],
      ['a number', 7],
      ['an array', [1]],
      ['an empty object', {}],
      ['a string that is no form', '{{{%%%'],
      ['no secret', { merchant: 'm', transId: 't', status: 'PAID' }],
      ['no merchant', { secret: 's', transId: 't', status: 'PAID' }],
      ['no id', { merchant: 'm', secret: 's', status: 'PAID' }],
      ['no status', { merchant: 'm', secret: 's', transId: 't' }],
      [
        'an array for a field, as a body parser makes of a repeated one',
        { merchant: ['a'], secret: 's', transId: 't', status: 'PAID' },
      ],
      ['an object for a field', { merchant: { $gt: '' }, secret: 's', transId: 't', status: 'PAID' }],
    ])('is null on %s, and never throws', (_, body) => {
      expect(gateway.parseNotification(body)).toBeNull()
    })
  })

  describe('acceptsSource', () => {
    it.each([
      ['loopback', '127.0.0.1'],
      ['loopback in IPv6', '::1'],
      ['loopback as Express reports it on a dual stack', '::ffff:127.0.0.1'],
      ['inside the CIDR', '198.51.100.7'],
      ['the edge of the CIDR', '198.51.100.255'],
      ['inside the CIDR, the ::ffff: form', '::ffff:198.51.100.7'],
      ['inside the CIDR, the ::ffff: hex form', '::ffff:c633:6407'],
    ])('takes %s', (_, ip) => {
      expect(gateway.acceptsSource(ip)).toBe(true)
    })

    it.each([
      ['outside the CIDR', '198.51.101.1'],
      ['outside the CIDR, the ::ffff: form', '::ffff:203.0.113.9'],
      ['another IPv6', '2001:db8::1'],
      ['nothing', ''],
      ['no address', 'jih.localhost'],
      ['a zone', 'fe80::1%eth0'],
    ])('refuses %s, and never throws', (_, ip) => {
      expect(gateway.acceptsSource(ip)).toBe(false)
    })
  })
})
