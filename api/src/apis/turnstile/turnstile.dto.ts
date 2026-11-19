/** The fields the api reads of Cloudflare's `siteverify` answer (Turnstile server-side validation). */
export interface TurnstileVerifyResponse {
  success?: boolean
  hostname?: string
  action?: string
  'error-codes'?: string[]
}

/** What a challenge token proved. */
export enum TurnstileOutcomeEnum {
  PASSED = 'passed',
  /** Cloudflare rejected it, or it was solved on another site or for another action. */
  REJECTED = 'rejected',
  /** Cloudflare could not be asked: the caller fails closed. */
  UNAVAILABLE = 'unavailable',
}
