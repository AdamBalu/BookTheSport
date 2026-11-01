import { Currency, Language, PaymentProvider } from '../../../generated/prisma'

export const PAYMENT_GATEWAYS = Symbol('PAYMENT_GATEWAYS')

export interface GatewayCredentials {
  merchantId: string
  secret: string
  testMode: boolean
}

export type PaymentChannel = 'all' | 'apple_pay' | 'google_pay'

export interface GatewayPaymentState {
  status: 'pending' | 'paid' | 'cancelled'
  amountMinor: number
  currency: Currency
  reference: string
  testMode: boolean
}

export interface GatewayNotification {
  merchantId: string
  transactionId: string
  status: string
  secret: string
  testMode: boolean
}

/**
 * Provider-neutral (PAY-1). No method is ever called inside a transaction. `create`, `status`, `cancel` and `verify`
 * reject when the gateway gave no usable answer; the rejection never carries a credential or a request body.
 */
export interface PaymentGateway {
  readonly provider: PaymentProvider
  create(
    c: GatewayCredentials,
    r: {
      amountMinor: number
      currency: Currency
      reference: string
      label: string
      payerName: string
      payerEmail: string | null
      payerPhone: string | null
      language: Language
      country: string
      channel: PaymentChannel
      expiresInMinutes: number
      returnUrl: string
    },
  ): Promise<{ transactionId: string; redirectUrl: string }>
  status(c: GatewayCredentials, transactionId: string): Promise<GatewayPaymentState>
  cancel(c: GatewayCredentials, transactionId: string): Promise<'cancelled' | 'not_cancellable'>
  /** Never retried by the adapter. `unknown` = the request may have been executed. */
  refund(
    c: GatewayCredentials,
    r: { transactionId: string; amountMinor: number; reference: string },
  ): Promise<'accepted' | 'refused' | 'turned_away' | 'unknown' | 'not_sent'>
  /** `ok: false` only when the gateway refused the credentials; rejects when it could not be asked at all. */
  verify(c: GatewayCredentials): Promise<{ ok: boolean; methods: readonly string[] }>
  acceptsSource(ip: string): boolean
  /** The sources the provider publishes for its notifications, as CIDRs. Rejects when it has no usable list to show. */
  publishedSources(): Promise<readonly string[]>
  /** Reads only what it needs; null when the body is not a notification. Never throws on extra fields. */
  parseNotification(body: unknown): GatewayNotification | null
}

/** Only the providers bound in `payments.module.ts`: `stripe` is an enum value with no adapter yet. */
export type PaymentGateways = Partial<Record<PaymentProvider, PaymentGateway>>

export const gatewayOf = (gateways: PaymentGateways, provider: PaymentProvider): PaymentGateway => {
  const gateway = gateways[provider]
  if (!gateway) throw new Error(`No payment gateway is bound for ${provider}.`)
  return gateway
}
