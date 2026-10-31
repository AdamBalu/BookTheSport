/** How a failed send is handled (design §5.2). */
type SmtpErrorClass = 'rejected' | 'temporary' | 'unavailable'

/** nodemailer's codes for "the mail server cannot be used right now", whoever the recipient is. */
const UNAVAILABLE_CODES: ReadonlySet<unknown> = new Set(['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'EAUTH'])
/** The server refuses our login, not the recipient: SMTP AUTH's permanent replies. */
const AUTH_RESPONSE_CODES: ReadonlySet<number> = new Set([530, 534, 535, 538])

const fieldOf = (err: unknown, field: 'code' | 'responseCode'): unknown =>
  typeof err === 'object' && err !== null ? (err as Record<string, unknown>)[field] : undefined

/** The SMTP reply code of a failure: the one part of a mail server's answer that may be logged (design §6). */
export const smtpResponseCode = (err: unknown): number | null => {
  const code = fieldOf(err, 'responseCode')
  return typeof code === 'number' ? code : null
}

/** Design §5.2. Anything unrecognised is temporary: the row retries, then fails visibly. Pure. */
export function classifySmtpError(err: unknown): SmtpErrorClass {
  const responseCode = smtpResponseCode(err)
  if (UNAVAILABLE_CODES.has(fieldOf(err, 'code'))) return 'unavailable'
  if (responseCode !== null && AUTH_RESPONSE_CODES.has(responseCode)) return 'unavailable'
  if (responseCode !== null && responseCode >= 500 && responseCode < 600) return 'rejected'
  return 'temporary'
}
