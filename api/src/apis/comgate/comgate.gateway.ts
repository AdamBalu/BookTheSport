import { HttpService } from '@nestjs/axios'
import { Injectable } from '@nestjs/common'
import { isAxiosError, Method } from 'axios'
import { BlockList } from 'node:net'
import { firstValueFrom } from 'rxjs'

import { PaymentProvider } from '../../../generated/prisma'
import { AppConfigService } from '../../config/app-config.service'
import {
  GatewayCredentials,
  GatewayNotification,
  GatewayPaymentState,
  PaymentGateway,
} from '../../payments/gateway/payment-gateway.port'
import { cidrBlockList, cidrListHas } from '../../utils/cidr.utils'
import {
  COMGATE_OK,
  ComgateError,
  NOT_CANCELLABLE_CODE,
  PRE_SEND_FAILURES,
  REFUND_REFUSED_CODES,
  REFUND_TURNED_AWAY_CODE,
  REFUND_TURNED_AWAY_STATUSES,
} from './comgate.errors'
import { ComgateMapper } from './comgate.mapper'

/** Design §2.9. */
const TIMEOUT_MS = 10_000
const REFUND_TIMEOUT_MS = 20_000

/** The public list of notification sources, beside the API on the same host (design §2.8). */
const PUBLISHED_SOURCES_PATH = '../ips-v4'

/** The REST reference's path; the notification page names another (design §2.8), so it lives in one place. */
const paymentPath = (transactionId: string) => `/payment/transId/${encodeURIComponent(transactionId)}.json`

interface ComgateAnswer {
  httpStatus: number
  body: unknown
}

const isClientError = (httpStatus: number) => httpStatus >= 400 && httpStatus < 500

/** The transport failure of a call, with nothing of the call in it. */
const transportOf = (err: unknown): string => (isAxiosError(err) ? (err.code ?? 'NETWORK') : 'NETWORK')

/** Comgate's REST API v2.0 behind the port. Never logs, never retries; every failure is a code the caller can log. */
@Injectable()
export class ComgateGateway implements PaymentGateway {
  readonly provider = PaymentProvider.comgate
  private readonly notifySources: BlockList

  constructor(
    private readonly http: HttpService,
    private readonly mapper: ComgateMapper,
    private readonly config: AppConfigService,
  ) {
    this.notifySources = cidrBlockList(config.comgate.notifyIps)
  }

  async create(
    c: GatewayCredentials,
    r: Parameters<PaymentGateway['create']>[1],
  ): Promise<{ transactionId: string; redirectUrl: string }> {
    const { httpStatus, body } = await this.callOrThrow(
      'create',
      c,
      'POST',
      '/payment.json',
      this.mapper.createBody(c, r),
    )
    const created = this.mapper.codeOf(body) === COMGATE_OK ? this.mapper.createdOf(body) : null
    if (!created) throw new ComgateError('create', { code: this.mapper.codeOf(body), httpStatus })
    return created
  }

  async status(c: GatewayCredentials, transactionId: string): Promise<GatewayPaymentState> {
    const { httpStatus, body } = await this.callOrThrow('status', c, 'GET', paymentPath(transactionId))
    const state = this.mapper.codeOf(body) === COMGATE_OK ? this.mapper.stateOf(body) : null
    if (!state) throw new ComgateError('status', { code: this.mapper.codeOf(body), httpStatus })
    return state
  }

  async cancel(c: GatewayCredentials, transactionId: string): Promise<'cancelled' | 'not_cancellable'> {
    const { httpStatus, body } = await this.callOrThrow('cancel', c, 'DELETE', paymentPath(transactionId))
    const code = this.mapper.codeOf(body)
    if (code === COMGATE_OK) return 'cancelled'
    if (code === NOT_CANCELLABLE_CODE) return 'not_cancellable'
    throw new ComgateError('cancel', { code, httpStatus })
  }

  async refund(
    c: GatewayCredentials,
    r: Parameters<PaymentGateway['refund']>[1],
  ): Promise<'accepted' | 'refused' | 'turned_away' | 'unknown' | 'not_sent'> {
    let answer: ComgateAnswer
    try {
      answer = await this.call(c, 'POST', '/refund.json', REFUND_TIMEOUT_MS, this.mapper.refundBody(c, r))
    } catch (err: unknown) {
      return PRE_SEND_FAILURES.has(transportOf(err)) ? 'not_sent' : 'unknown'
    }
    const code = this.mapper.codeOf(answer.body)
    if (code === COMGATE_OK) return 'accepted'
    if (REFUND_TURNED_AWAY_STATUSES.has(answer.httpStatus) || code === REFUND_TURNED_AWAY_CODE) return 'turned_away'
    if (code !== null) return REFUND_REFUSED_CODES.has(code) ? 'refused' : 'unknown'
    // No code: any other 4xx refused it; a 5xx or a bare 2xx proves nothing.
    return isClientError(answer.httpStatus) ? 'refused' : 'unknown'
  }

  async verify(c: GatewayCredentials): Promise<{ ok: boolean; methods: readonly string[] }> {
    const { httpStatus, body } = await this.callOrThrow('verify', c, 'GET', '/method.json')
    const methods = httpStatus === 200 ? this.mapper.methodsOf(body) : null
    if (methods) return { ok: true, methods }
    // A 4xx here can only be about the credentials or the whitelist; anything else says nothing about them.
    if (isClientError(httpStatus)) return { ok: false, methods: [] }
    throw new ComgateError('verify', { code: this.mapper.codeOf(body), httpStatus })
  }

  async publishedSources(): Promise<readonly string[]> {
    const { apiUrl } = this.config.comgate
    let answer: { status: number; data: unknown }
    try {
      // A public list: a merchant's secret has no business on this call.
      answer = await firstValueFrom(
        this.http.get<unknown>(new URL(PUBLISHED_SOURCES_PATH, `${apiUrl}/`).href, {
          timeout: TIMEOUT_MS,
          responseType: 'text',
          validateStatus: () => true,
        }),
      )
    } catch (err: unknown) {
      throw new ComgateError('published-ips', { transport: transportOf(err) })
    }
    const sources = answer.status === 200 ? this.mapper.sourcesOf(answer.data) : null
    if (sources === null) throw new ComgateError('published-ips', { httpStatus: answer.status })
    return sources
  }

  acceptsSource(ip: string): boolean {
    return cidrListHas(this.notifySources, ip)
  }

  parseNotification(body: unknown): GatewayNotification | null {
    return this.mapper.notificationOf(body)
  }

  private async callOrThrow(
    operation: string,
    c: GatewayCredentials,
    method: Method,
    url: string,
    data?: unknown,
  ): Promise<ComgateAnswer> {
    try {
      return await this.call(c, method, url, TIMEOUT_MS, data)
    } catch (err: unknown) {
      throw new ComgateError(operation, { transport: transportOf(err) })
    }
  }

  /** Any HTTP status comes back as an answer, because Comgate's `code` may sit in a 4xx body. */
  private async call(
    c: GatewayCredentials,
    method: Method,
    url: string,
    timeout: number,
    data?: unknown,
  ): Promise<ComgateAnswer> {
    const { status, data: body } = await firstValueFrom(
      this.http.request<unknown>({
        method,
        url,
        data,
        timeout,
        headers: { Authorization: this.mapper.basicAuth(c), Accept: 'application/json' },
        validateStatus: () => true,
      }),
    )
    return { httpStatus: status, body }
  }
}
