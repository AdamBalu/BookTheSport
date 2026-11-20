import { randomBytes } from 'node:crypto'

/**
 * The simulator of Comgate's documented REST API v2.0 (payments design §2.8, §2.9), as a pure state machine: no network,
 * no timers. `comgate.mock.ts` puts MSW over it for the Jest suites, `server.ts` a real HTTP server for evidence and
 * Playwright. Built from apidoc.comgate.cz; where the documentation is silent the behaviour is a labelled assumption
 * listed in the payments plan's running notes, and a real capture replaces it when an account exists.
 */

/** Throwaway accounts of the simulator: nothing real has these. Two, for "another merchant" scenarios. */
export const FAKE_COMGATE_ACCOUNTS = [
  { merchant: 'fake-merchant-1', secret: 'fake-secret-1-not-real' },
  { merchant: 'fake-merchant-2', secret: 'fake-secret-2-not-real' },
] as const

/** What the simulator publishes at `/ips-v4`, as the real gateway does: loopback, since it pushes from here. */
const FAKE_PUBLISHED_IPS = ['127.0.0.1/32', '::1/128']

export type FakePaymentStatus = 'PENDING' | 'PAID' | 'CANCELLED'
export type FakeRefundOutcome = 'unknown' | '1402'

export interface FakeRequest {
  method: string
  /** From `/v2.0/` on. */
  path: string
  authorization: string | null
  body: unknown
}

export interface FakeResponse {
  status: number
  body: Record<string, unknown> | null
}

interface FakeRefund {
  amount: number
  refId: string | null
  test: boolean
  /** Answered with 1500 after executing: what makes `unknown` dangerous. */
  answeredUnknown: boolean
}

export interface FakePayment {
  transId: string
  merchant: string
  test: boolean
  price: number
  curr: string
  label: string
  refId: string
  method: string
  fullName: string
  email: string | null
  phone: string | null
  status: FakePaymentStatus
  urlPaid: string | null
  urlCancelled: string | null
  urlPending: string | null
  createdAt: number
  expiresAt: number
  refunds: FakeRefund[]
}

/** Everything the state holds, as JSON: what `FAKE_COMGATE_STATE_FILE` keeps across a restart. */
export interface FakeComgateSnapshot {
  version: 1
  payments: FakePayment[]
  accounts: [string, string][]
  publishedIps: string[]
  nextRefund: FakeRefundOutcome | null
  nextCreateFails: boolean
  expiredUnpushed: string[]
}

const MINUTE_MS = 60_000
const UNIT_MINUTES: Readonly<Record<string, number>> = { m: 1, h: 60, d: 1_440 }
const MIN_EXPIRATION_MINUTES = 30
const MAX_EXPIRATION_MINUTES = 7 * 1_440
/** "A redirect to the paid URL is only made within an hour of creation." */
const PAID_REDIRECT_MS = 60 * MINUTE_MS
/** The documented minimum and maximum `price` in the smallest unit, for the two currencies the product sells in. */
const PRICE_LIMITS: Readonly<Record<string, readonly [number, number]>> = {
  CZK: [100, 100_000_000],
  EUR: [10, 4_000_000],
}
const OTHER_CURRENCIES = ['PLN', 'HUF', 'USD', 'GBP', 'RON', 'HRK', 'NOK', 'SEK']
const LANGUAGES = 'bg cs da de el en es et fi fr hr hu it lt lv nl no pl pt ro ru sl sk sv uk vi'.split(' ')
const COUNTRIES = 'ALL AT BE CY CZ DE EE EL ES FI FR GB HR HU IE IT LT LU LV MT NL NO PL PT RO SI SK SE US'.split(' ')
const METHODS = [
  { id: 'CARD_CZ_COMGATE', group: 'CARD', groupLabel: 'Card', name: 'Card payment', name_short: 'Card' },
  { id: 'BANK_CZ_CS_P', group: 'BANK', groupLabel: 'Bank', name: 'Česká spořitelna', name_short: 'ČS' },
  { id: 'APPLEPAY_REDIRECT', group: 'CARD', groupLabel: 'Card', name: 'Apple Pay', name_short: 'Apple Pay' },
  { id: 'GOOGLEPAY_REDIRECT', group: 'CARD', groupLabel: 'Card', name: 'Google Pay', name_short: 'Google Pay' },
]
const METHOD_IDS = ['ALL', ...METHODS.map((method) => method.id)]

const answer = (status: number, code: number, message: string, extra: Record<string, unknown> = {}): FakeResponse => ({
  status,
  body: { code, message, ...extra },
})
const badRequest = (message: string) => answer(400, 1400, message)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const stringOr = (value: unknown, fallback: string | null) =>
  typeof value === 'string' && value !== '' ? value : fallback
const flag = (value: unknown) => value === true || value === 'true'

const expirationMinutes = (value: unknown): number | null => {
  if (value === undefined) return MIN_EXPIRATION_MINUTES
  const match = typeof value === 'string' ? /^(\d+)([mhd])$/.exec(value) : null
  if (!match) return null
  const minutes = Number(match[1]) * (UNIT_MINUTES[match[2] ?? ''] ?? 0)
  return minutes >= MIN_EXPIRATION_MINUTES && minutes <= MAX_EXPIRATION_MINUTES ? minutes : null
}

const newTransId = () => (randomBytes(6).toString('hex').toUpperCase().match(/.{4}/g) ?? []).join('-')

export class FakeComgateState {
  readonly payments = new Map<string, FakePayment>()
  /** A suite or `POST /__control/published-ips?list=` changes it, as Comgate might. */
  publishedIps = FAKE_PUBLISHED_IPS
  /**
   * `FAKE_COMGATE_UNKNOWN_AS_CANCELLED`: status and cancel of a transaction nobody knows answer as for a cancelled one,
   * so a payment orphaned by a restart without the state file ends. Off by default, as a real gateway answers 1400.
   */
  unknownAsCancelled = false
  private readonly accounts = new Map<string, string>()
  private nextRefund: FakeRefundOutcome | null = null
  private nextCreateFails = false
  private expiredUnpushed: FakePayment[] = []

  constructor(
    /** The origin of the payment page in `redirect`. */
    public pageOrigin: string,
    private readonly now: () => number = Date.now,
  ) {
    this.reset()
  }

  reset(): void {
    this.publishedIps = FAKE_PUBLISHED_IPS
    this.payments.clear()
    this.accounts.clear()
    this.nextRefund = null
    this.nextCreateFails = false
    this.expiredUnpushed = []
    for (const { merchant, secret } of FAKE_COMGATE_ACCOUNTS) this.accounts.set(merchant, secret)
  }

  snapshot(): FakeComgateSnapshot {
    return {
      version: 1,
      payments: [...this.payments.values()],
      accounts: [...this.accounts.entries()],
      publishedIps: [...this.publishedIps],
      nextRefund: this.nextRefund,
      nextCreateFails: this.nextCreateFails,
      expiredUnpushed: this.expiredUnpushed.map((payment) => payment.transId),
    }
  }

  /** Replaces everything with a snapshot; payments keep their ids, statuses and expiry. */
  restore(snapshot: FakeComgateSnapshot): void {
    this.reset()
    for (const payment of snapshot.payments) this.payments.set(payment.transId, { ...payment })
    this.accounts.clear()
    for (const [merchant, secret] of snapshot.accounts) this.accounts.set(merchant, secret)
    this.publishedIps = [...snapshot.publishedIps]
    this.nextRefund = snapshot.nextRefund
    this.nextCreateFails = snapshot.nextCreateFails
    this.expiredUnpushed = snapshot.expiredUnpushed.flatMap((transId) => this.payments.get(transId) ?? [])
  }

  /** Adds an account, or rotates its secret: the old one stops working at once, as a merchant's does. */
  setAccount(merchant: string, secret: string): void {
    this.accounts.set(merchant, secret)
  }

  failNextCreate(): void {
    this.nextCreateFails = true
  }

  answerNextRefund(outcome: FakeRefundOutcome): void {
    this.nextRefund = outcome
  }

  /** The one entry point for `/v2.0/…`: both transports go through here. */
  handle(request: FakeRequest): FakeResponse {
    this.expire()
    const merchant = this.authenticate(request.authorization)
    // Undocumented: what a wrong secret or an IP off the whitelist answers (assumption, running notes).
    if (merchant === null) return answer(401, 1400, 'Unauthorized.')
    const key = `${request.method.toUpperCase()} ${request.path}`
    if (key === 'POST /v2.0/payment.json') return this.create(merchant, request.body)
    if (key === 'POST /v2.0/refund.json') return this.refund(merchant, request.body)
    if (key === 'GET /v2.0/method.json') return { status: 200, body: { methods: METHODS } }
    const transId = /^\/v2\.0\/payment\/transId\/([^/]+)\.json$/.exec(request.path)?.[1]
    if (transId !== undefined) {
      if (request.method.toUpperCase() === 'GET') return this.status(merchant, decodeURIComponent(transId))
      if (request.method.toUpperCase() === 'DELETE') return this.cancel(merchant, decodeURIComponent(transId))
    }
    return answer(405, 1400, 'Method not allowed.')
  }

  /** The payer paid on the page. */
  pay(transId: string): FakePayment | null {
    this.expire()
    return this.settle(transId, 'PAID', 'PENDING')
  }

  /** Late money: a bank transfer arriving on a payment that had already ended (design §2.8, an assumption). */
  payLate(transId: string): FakePayment | null {
    return this.settle(transId, 'PAID', 'CANCELLED')
  }

  /** The payer pressed "Zrušit" on the page, or the scenario ended the payment early. */
  cancelByPayer(transId: string): FakePayment | null {
    this.expire()
    return this.settle(transId, 'CANCELLED', 'PENDING')
  }

  /** Payments that ran past `expirationTime` since the last call, once each, so a transport can push them. */
  takeExpired(): FakePayment[] {
    this.expire()
    const expired = this.expiredUnpushed
    this.expiredUnpushed = []
    return expired
  }

  /** Where the page sends the payer back to; none to the paid URL an hour after creation, as documented. */
  returnUrlOf(payment: FakePayment): string | null {
    if (payment.status === 'PENDING') return payment.urlPending
    if (payment.status === 'CANCELLED') return payment.urlCancelled
    return this.now() - payment.createdAt <= PAID_REDIRECT_MS ? payment.urlPaid : null
  }

  /** The JSON push of a final payment, with every documented field and one the documentation doesn't have. */
  notificationOf(payment: FakePayment): Record<string, string> {
    return {
      transId: payment.transId,
      merchant: payment.merchant,
      test: String(payment.test),
      price: String(payment.price),
      curr: payment.curr,
      label: payment.label,
      refId: payment.refId,
      email: payment.email ?? '',
      secret: this.accounts.get(payment.merchant) ?? '',
      status: payment.status,
      full_name: payment.fullName,
      payerId: 'fake-payer',
      payer_name: payment.fullName,
      payer_acc: 'CZ0000000000000000000000',
      phone: payment.phone ?? '',
      method: payment.method,
      account: 'fake-account',
      name: 'fake-product',
      fee: 'unknown',
      vs: '0000000000',
      billing_addr_city: 'Praha',
      billing_addr_street: 'Fake 1',
      billing_addr_postal_code: '10000',
      billing_addr_country: 'CZ',
      delivery: 'ELECTRONIC_DELIVERY',
      home_delivery_city: '',
      home_delivery_street: '',
      home_delivery_postal_code: '',
      home_delivery_country: '',
      category: 'OTHER',
      appliedFee: '0',
      appliedFeeType: 'EU_CONSUMER',
      cardValid: '',
      cardNumber: '',
      paymentErrorReason: payment.status === 'CANCELLED' ? 'CUSTOMER_CLICK' : '',
      threeDSPreference: 'NOT_ALLOWED',
      threeDSApplied: 'false',
      undocumentedFutureField: 'ignored',
    }
  }

  private expire(): void {
    for (const payment of this.payments.values()) {
      if (payment.status === 'PENDING' && payment.expiresAt <= this.now()) {
        payment.status = 'CANCELLED'
        this.expiredUnpushed.push(payment)
      }
    }
  }

  private settle(transId: string, to: FakePaymentStatus, from: FakePaymentStatus): FakePayment | null {
    const payment = this.payments.get(transId)
    if (payment?.status !== from) return null
    payment.status = to
    return payment
  }

  private authenticate(authorization: string | null): string | null {
    const encoded = /^Basic (.+)$/.exec(authorization ?? '')?.[1]
    if (encoded === undefined) return null
    const decoded = Buffer.from(encoded, 'base64').toString('utf8')
    const colon = decoded.indexOf(':')
    const merchant = decoded.slice(0, colon)
    return colon > 0 && this.accounts.get(merchant) === decoded.slice(colon + 1) ? merchant : null
  }

  private create(merchant: string, body: unknown): FakeResponse {
    if (this.nextCreateFails) {
      this.nextCreateFails = false
      return { status: 500, body: null }
    }
    if (!isRecord(body)) return badRequest('A JSON body is required.')
    const refused = this.createRefusal(body)
    if (refused) return refused
    const transId = newTransId()
    const createdAt = this.now()
    this.payments.set(transId, {
      transId,
      merchant,
      test: flag(body.test),
      price: body.price as number,
      curr: body.curr as string,
      label: body.label as string,
      refId: body.refId as string,
      method: body.method as string,
      fullName: body.fullName as string,
      email: stringOr(body.email, null),
      phone: stringOr(body.phone, null),
      status: 'PENDING',
      urlPaid: stringOr(body.url_paid, null),
      urlCancelled: stringOr(body.url_cancelled, null),
      urlPending: stringOr(body.url_pending, null),
      createdAt,
      expiresAt: createdAt + (expirationMinutes(body.expirationTime) ?? MIN_EXPIRATION_MINUTES) * MINUTE_MS,
      refunds: [],
    })
    return answer(201, 0, 'OK', { transId, redirect: `${this.pageOrigin}/pay/${transId}` })
  }

  private createRefusal(body: Record<string, unknown>): FakeResponse | null {
    const { price, curr, label, refId, method, fullName, email, phone, lang, country, expirationTime } = body
    if (typeof label !== 'string' || label.length < 1 || label.length > 16) return badRequest('A label is 1–16 long.')
    if (typeof refId !== 'string' || refId === '' || typeof fullName !== 'string' || fullName === '') {
      return badRequest('refId and fullName are required.')
    }
    if (!stringOr(email, null) && !stringOr(phone, null)) return badRequest('email or phone is required.')
    if (expirationMinutes(expirationTime) === null) return badRequest('expirationTime is 30 minutes to 7 days.')
    if (typeof curr !== 'string' || !(curr in PRICE_LIMITS || OTHER_CURRENCIES.includes(curr))) {
      return answer(400, 1310, 'Unknown currency.')
    }
    const [min, max] = PRICE_LIMITS[curr] ?? [1, Number.MAX_SAFE_INTEGER]
    if (typeof price !== 'number' || !Number.isInteger(price) || price < min || price > max) {
      return answer(400, 1309, 'Incorrect amount.')
    }
    if (typeof method !== 'string' || method === '') return answer(400, 1103, 'Method incorrectly specified.')
    if (!METHOD_IDS.includes(method)) return answer(400, 1308, 'Selected payment method not allowed.')
    if (lang !== undefined && (typeof lang !== 'string' || !LANGUAGES.includes(lang)))
      return answer(400, 1102, 'Language not supported.')
    if (country !== undefined && (typeof country !== 'string' || !COUNTRIES.includes(country)))
      return badRequest('Unknown country.')
    return null
  }

  private ownPayment(merchant: string, transId: unknown): FakePayment | null {
    const payment = typeof transId === 'string' ? this.payments.get(transId) : undefined
    return payment?.merchant === merchant ? payment : null
  }

  private status(merchant: string, transId: string): FakeResponse {
    const payment = this.ownPayment(merchant, transId)
    if (!payment && this.isUnknown(transId)) return this.unknownStatus(transId)
    if (!payment) return badRequest('Payment not found.')
    return answer(200, 0, 'OK', {
      test: String(payment.test),
      price: String(payment.price),
      curr: payment.curr,
      label: payment.label,
      refId: payment.refId,
      payerId: 'fake-payer',
      method: payment.method,
      account: 'fake-account',
      email: payment.email ?? '',
      name: 'fake-product',
      phone: payment.phone ?? '',
      transId: payment.transId,
      status: payment.status,
      payerName: payment.fullName,
      payerAcc: 'CZ0000000000000000000000',
      fee: 'unknown',
      vs: '0000000000',
      paymentErrorReason: payment.status === 'CANCELLED' ? 'CUSTOMER_CLICK' : 'NOT_SPECIFIED',
    })
  }

  private cancel(merchant: string, transId: string): FakeResponse {
    const payment = this.ownPayment(merchant, transId)
    if (!payment && this.isUnknown(transId)) return answer(200, 0, 'OK')
    if (payment?.status !== 'PENDING') return answer(200, 1400, 'Cannot change to CANCELLED.')
    payment.status = 'CANCELLED'
    return answer(200, 0, 'OK')
  }

  private isUnknown(transId: string): boolean {
    return this.unknownAsCancelled && !this.payments.has(transId)
  }

  /**
   * A cancelled payment's shape. Its figures are gone with the lost state, so they are placeholders, and an api that checks
   * them against its own (the payment confirmer does) refuses the answer as a mismatch: the cancel above is what ends it.
   */
  private unknownStatus(transId: string): FakeResponse {
    return answer(200, 0, 'OK', {
      test: 'true',
      price: '0',
      curr: 'CZK',
      label: '',
      refId: transId,
      payerId: 'fake-payer',
      method: 'ALL',
      account: 'fake-account',
      email: '',
      name: 'fake-product',
      phone: '',
      transId,
      status: 'CANCELLED',
      payerName: '',
      payerAcc: '',
      fee: 'unknown',
      vs: '0000000000',
      paymentErrorReason: 'EXPIRED',
    })
  }

  private refund(merchant: string, body: unknown): FakeResponse {
    const outcome = this.nextRefund
    this.nextRefund = null
    if (outcome === '1402') return answer(200, 1402, 'Refund amount higher than allowed.')
    if (!isRecord(body)) return badRequest('A JSON body is required.')
    const payment = this.ownPayment(merchant, body.transId)
    const { amount } = body
    if (!payment || typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0) {
      return badRequest('transId and a positive integer amount are required.')
    }
    // "A test payment takes only a test refund"; the reverse is the same assumption.
    if (flag(body.test) !== payment.test) return badRequest('A test refund applies only to a test payment.')
    if (payment.status === 'CANCELLED') return answer(200, 1401, 'Refunded payment is CANCELLED.')
    if (payment.status !== 'PAID') return badRequest('Only a PAID payment can be refunded.')
    const refunded = payment.refunds.reduce((sum, refund) => sum + refund.amount, 0)
    if (refunded + amount > payment.price) return answer(200, 1402, 'Refund amount higher than allowed.')
    payment.refunds.push({
      amount,
      refId: stringOr(body.refId, payment.refId),
      test: payment.test,
      answeredUnknown: outcome === 'unknown',
    })
    return outcome === 'unknown' ? answer(500, 1500, 'Unexpected error.') : answer(200, 0, 'OK')
  }
}
