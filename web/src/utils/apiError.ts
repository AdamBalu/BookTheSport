import { isAxiosError } from 'axios'

import type { ErrorCode, ErrorDto, UnpricedQuoteDto } from 'src/api/model'

// A flow that cannot go on without a price (checkout) got the price check's "no price": read as the write's refusal.
export class PriceUnavailableError extends Error {
  constructor(readonly unpriced: UnpricedQuoteDto) {
    super('This time has no price.')
  }
}

export const apiErrorCode = (error: unknown): ErrorCode | null => {
  if (error instanceof PriceUnavailableError) return 'PRICE_UNAVAILABLE'
  if (!isAxiosError(error)) return null
  const body: unknown = error.response?.data
  return typeof body === 'object' && body !== null && 'code' in body ? (body as ErrorDto).code : null
}

// The i18n key of the toast for a failed request: the api's error code when it sent one, else the generic copy.
export const errorMessageKey = (error: unknown, fallback = 'common.error.save') => {
  const code = apiErrorCode(error)
  return code ? `errors.${code}` : fallback
}

const CONFLICT = 409

export const apiErrorStatus = (error: unknown): number | null =>
  error instanceof PriceUnavailableError ? CONFLICT : isAxiosError(error) ? (error.response?.status ?? null) : null

// class-validator's messages on a VALIDATION_FAILED answer.
export const apiErrorDetails = (error: unknown): string[] => {
  if (error instanceof PriceUnavailableError) {
    const { reason, date, minute } = error.unpriced
    return [reason, date, String(minute)]
  }
  if (!isAxiosError(error)) return []
  const body: unknown = error.response?.data
  return typeof body === 'object' && body !== null && 'details' in body ? ((body as ErrorDto).details ?? []) : []
}

const FIRST_SERVER_ERROR = 500

// A network failure or a 5xx is worth another try; a 4xx is the api's answer.
export const isTransientError = (error: unknown) => {
  const status = apiErrorStatus(error)
  return status === null || status >= FIRST_SERVER_ERROR
}

// The values of an archive refusal's copy: how many bookings are still to come (breaker S1).
export const archiveRefusalValues = (error: unknown) =>
  apiErrorCode(error) === 'CATALOGUE_ITEM_HAS_BOOKINGS' ? { count: Number(apiErrorDetails(error)[0] ?? 0) } : {}
