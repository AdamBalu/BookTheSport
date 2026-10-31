import { Injectable } from '@nestjs/common'

import { Currency } from '../../../generated/prisma'
import {
  GatewayCredentials,
  GatewayNotification,
  GatewayPaymentState,
  PaymentChannel,
  PaymentGateway,
} from '../../payments/gateway/payment-gateway.port'
import { isCidrList } from '../../utils/cidr.utils'

type CreateRequest = Parameters<PaymentGateway['create']>[1]
type RefundRequest = Parameters<PaymentGateway['refund']>[1]

/** `price` and `amount` are in the smallest currency unit per the REST reference; a real account confirms it (§16). */
const COMGATE_UNITS_PER_MINOR = 1
const MAX_LABEL_LENGTH = 16

const CHANNEL_METHODS: Readonly<Record<PaymentChannel, string>> = {
  all: 'ALL',
  apple_pay: 'APPLEPAY_REDIRECT',
  google_pay: 'GOOGLEPAY_REDIRECT',
}

/** AUTHORIZED is a preauth's state: v1 never asks for one, so it is not a result. Anything else is not mapped. */
const PAYMENT_STATUSES: ReadonlyMap<unknown, GatewayPaymentState['status']> = new Map([
  ['PENDING', 'pending'],
  ['AUTHORIZED', 'pending'],
  ['PAID', 'paid'],
  ['CANCELLED', 'cancelled'],
])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A non-empty string; or a JSON number, where the documentation doesn't say which of the two arrives. */
const textOf = (value: unknown): string | null => {
  if (typeof value === 'number') return String(value)
  return typeof value === 'string' && value !== '' ? value : null
}

/** The status answer documents `"true"` and `"false"`; the create request sends a real boolean. */
const flagOf = (value: unknown): boolean | null => {
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return null
}

/** The status answer documents `price` as a string, `code` as an integer. */
const integerOf = (value: unknown): number | null => {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof number === 'number' && Number.isSafeInteger(number) ? number : null
}

/** Everything Comgate names is here: field names, method values, units, the answers' shapes. */
@Injectable()
export class ComgateMapper {
  /** payments.comgate.cz/ips-v4: one CIDR per line. Null for anything else, so an error page is never a "changed list". */
  sourcesOf(body: unknown): string[] | null {
    if (typeof body !== 'string') return null
    const sources = body.split(/\s+/).filter((line) => line !== '')
    return sources.length > 0 && isCidrList(sources.join(',')) ? sources : null
  }

  basicAuth(c: GatewayCredentials): string {
    return `Basic ${Buffer.from(`${c.merchantId}:${c.secret}`, 'utf8').toString('base64')}`
  }

  createBody(c: GatewayCredentials, r: CreateRequest): Record<string, unknown> {
    return {
      test: c.testMode,
      price: r.amountMinor * COMGATE_UNITS_PER_MINOR,
      curr: r.currency,
      label: r.label.slice(0, MAX_LABEL_LENGTH),
      refId: r.reference,
      method: CHANNEL_METHODS[r.channel],
      fullName: r.payerName,
      ...(r.payerEmail === null ? {} : { email: r.payerEmail }),
      ...(r.payerPhone === null ? {} : { phone: r.payerPhone }),
      country: r.country,
      lang: r.language,
      expirationTime: `${String(r.expiresInMinutes)}m`,
      dynamicExpiration: false,
      url_paid: r.returnUrl,
      url_cancelled: r.returnUrl,
      url_pending: r.returnUrl,
    }
  }

  refundBody(c: GatewayCredentials, r: RefundRequest): Record<string, unknown> {
    return {
      test: c.testMode,
      transId: r.transactionId,
      amount: r.amountMinor * COMGATE_UNITS_PER_MINOR,
      refId: r.reference,
    }
  }

  /** The answer's `code`, or null when the body holds none (an HTML error page, a 204). */
  codeOf(answer: unknown): number | null {
    return isRecord(answer) ? integerOf(answer.code) : null
  }

  createdOf(answer: unknown): { transactionId: string; redirectUrl: string } | null {
    if (!isRecord(answer)) return null
    const transactionId = textOf(answer.transId)
    const redirectUrl = textOf(answer.redirect)
    return transactionId === null || redirectUrl === null ? null : { transactionId, redirectUrl }
  }

  /** Null when a field that decides anything is missing: such an answer must never confirm a payment. */
  stateOf(answer: unknown): GatewayPaymentState | null {
    if (!isRecord(answer)) return null
    const status = PAYMENT_STATUSES.get(answer.status)
    const price = integerOf(answer.price)
    const currency = Object.values(Currency).find((value) => value === answer.curr)
    const reference = textOf(answer.refId)
    const testMode = flagOf(answer.test)
    if (!status || price === null || !currency || reference === null || testMode === null) return null
    return { status, amountMinor: price / COMGATE_UNITS_PER_MINOR, currency, reference, testMode }
  }

  /** The ids of `GET method.json`; null when the answer holds no list. */
  methodsOf(answer: unknown): string[] | null {
    if (!isRecord(answer) || !Array.isArray(answer.methods)) return null
    return (answer.methods as unknown[]).flatMap((method) => {
      const id = isRecord(method) ? textOf(method.id) : null
      return id === null ? [] : [id]
    })
  }

  /**
   * JSON under REST v2.0, form-encoded under the old API, parsed by the body parser or as the raw string. Reads five of
   * the documented fields. `test` decides nothing (only the status answer does), so a push without a readable one still
   * counts: refusing it would make Comgate retry 1000 times.
   */
  notificationOf(body: unknown): GatewayNotification | null {
    const fields = typeof body === 'string' ? Object.fromEntries(new URLSearchParams(body)) : body
    if (!isRecord(fields)) return null
    const merchantId = textOf(fields.merchant)
    const transactionId = textOf(fields.transId)
    const status = textOf(fields.status)
    const secret = textOf(fields.secret)
    if (merchantId === null || transactionId === null || status === null || secret === null) return null
    return { merchantId, transactionId, status, secret, testMode: flagOf(fields.test) ?? false }
  }
}
