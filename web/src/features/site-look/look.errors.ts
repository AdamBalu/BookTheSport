import { isAxiosError } from 'axios'

import { errorMessageKey } from 'src/utils/apiError'

const SVG_REASONS = ['text', 'filter', 'image', 'external_reference', 'too_complex', 'unsupported_content'] as const

const svgReason = (error: unknown) => {
  if (!isAxiosError(error)) return null
  const body: unknown = error.response?.data
  if (typeof body !== 'object' || body === null || !('code' in body) || body.code !== 'SVG_NOT_SUPPORTED') return null
  const details: unknown = 'details' in body ? body.details : null
  const reason = Array.isArray(details) ? (details[0] as unknown) : null
  return SVG_REASONS.find((known) => known === reason) ?? null
}

// A refused SVG says what to change in the file (the api names the feature in `details`).
export const logoErrorKey = (error: unknown) => {
  const reason = svgReason(error)
  return reason ? `look.logo.svgNotSupported.${reason}` : errorMessageKey(error)
}
