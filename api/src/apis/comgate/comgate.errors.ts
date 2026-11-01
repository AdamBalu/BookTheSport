/** apidoc.comgate.cz/en/api/rest: `code` of a successful call. */
export const COMGATE_OK = 0

/** The answer codes the REST reference documents, across create, status, cancel and refund. */
const CODE_MEANINGS: Readonly<Record<number, string>> = {
  1100: 'unknown error',
  1102: 'language not supported',
  1103: 'method incorrectly specified',
  1104: 'unable to load payment',
  1107: 'payment price not supported',
  1200: 'database error',
  1301: 'unknown e-shop',
  1303: 'missing link or language',
  1304: 'invalid category',
  1305: 'product description missing',
  1306: 'choose the correct method',
  1308: 'selected payment method not allowed',
  1309: 'incorrect amount',
  1310: 'unknown currency',
  1311: 'invalid client bank account identifier',
  1316: 'e-shop does not allow recurring payments',
  1317: 'invalid method, no recurring support',
  1319: 'payment cannot be created, bank-side problem',
  1399: 'unexpected result from database',
  1400: 'bad request',
  1401: 'refunded payment is cancelled',
  1402: 'refund amount higher than allowed',
  1500: 'unexpected error',
}

/** Cancel: not found, not PENDING, or unauthorized. The payment simply cannot be cancelled. */
export const NOT_CANCELLABLE_CODE = 1400

/**
 * A refund the gateway says it did not take. Every other code, 1100, 1200 and 1500 above all, may have been executed
 * (design §2.8), and a retry could pay twice: those are `unknown`.
 */
export const REFUND_REFUSED_CODES: ReadonlySet<number> = new Set([1401, 1402])

/**
 * Turned away before looking at the refund: a wrong secret or our IP off the whitelist. It says nothing about the refund,
 * and an egress change would refuse every refund of every centre at once, so these are not refusals (plan, T4's note).
 */
export const REFUND_TURNED_AWAY_STATUSES: ReadonlySet<number> = new Set([401, 403])
export const REFUND_TURNED_AWAY_CODE = 1400

/** Connection refused and DNS: proven before anything was sent (design §2.7). A reset or a timeout proves nothing. */
export const PRE_SEND_FAILURES: ReadonlySet<string> = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
])

interface ComgateFailure {
  /** The answer's `code`, when it had one. */
  code?: number | null
  httpStatus?: number
  /** The transport's error code, e.g. ECONNREFUSED, when no answer came. */
  transport?: string
}

/**
 * Built from a code and a status only: never holds the axios error, whose config carries the Authorization header, nor
 * Comgate's own `message`, nor anything of the request, so it is safe to log and to send to Sentry.
 */
export class ComgateError extends Error {
  readonly code: number | null
  readonly httpStatus: number | null
  readonly transport: string | null

  constructor(operation: string, failure: ComgateFailure) {
    const { code = null, httpStatus = null, transport = null } = failure
    const detail = [
      code === null ? null : `code ${String(code)} (${CODE_MEANINGS[code] ?? 'undocumented'})`,
      httpStatus === null ? null : `HTTP ${String(httpStatus)}`,
      transport,
    ]
    super(`Comgate ${operation} failed: ${detail.filter(Boolean).join(', ') || 'unusable answer'}.`)
    this.name = 'ComgateError'
    this.code = code
    this.httpStatus = httpStatus
    this.transport = transport
  }
}
