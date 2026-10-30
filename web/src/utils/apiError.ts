import { isAxiosError } from 'axios'

import type { ErrorCode, ErrorDto } from 'src/api/model'

export const apiErrorCode = (error: unknown): ErrorCode | null => {
  if (!isAxiosError(error)) return null
  const body: unknown = error.response?.data
  return typeof body === 'object' && body !== null && 'code' in body ? (body as ErrorDto).code : null
}

// The i18n key of the toast for a failed request: the api's error code when it sent one, else the generic copy.
export const errorMessageKey = (error: unknown, fallback = 'common.error.save') => {
  const code = apiErrorCode(error)
  return code ? `errors.${code}` : fallback
}

export const apiErrorStatus = (error: unknown): number | null =>
  isAxiosError(error) ? (error.response?.status ?? null) : null

// class-validator's messages on a VALIDATION_FAILED answer.
export const apiErrorDetails = (error: unknown): string[] => {
  if (!isAxiosError(error)) return []
  const body: unknown = error.response?.data
  return typeof body === 'object' && body !== null && 'details' in body ? ((body as ErrorDto).details ?? []) : []
}
