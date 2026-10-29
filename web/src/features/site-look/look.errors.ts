import { isAxiosError } from 'axios'

import { SvgRefusalReason } from 'src/api/model'
import { errorMessageKey } from 'src/utils/apiError'

const LOGO_TYPES = ['image/svg+xml', 'image/png', 'image/jpeg', 'image/webp']
// The api's logo limit (design §3); the client says so before uploading.
const LOGO_MAX_BYTES = 2 * 1024 * 1024

export const LOGO_ACCEPT = LOGO_TYPES.join(',')

const svgReason = (error: unknown) => {
  if (!isAxiosError(error)) return null
  const body: unknown = error.response?.data
  if (typeof body !== 'object' || body === null || !('code' in body) || body.code !== 'SVG_NOT_SUPPORTED') return null
  const details: unknown = 'details' in body ? body.details : null
  const reason = Array.isArray(details) ? (details[0] as unknown) : null
  return Object.values(SvgRefusalReason).find((known) => known === reason) ?? null
}

// A refused SVG says what to change in the file (the api names the feature in `details`).
export const logoErrorKey = (error: unknown) => {
  const reason = svgReason(error)
  return reason ? `look.logo.svgNotSupported.${reason}` : errorMessageKey(error, 'look.logo.uploadFailed')
}

// The same answer the api would give, without sending the file; an unknown type (empty) is left to the api.
export const logoFileProblemKey = (file: File) => {
  if (file.type !== '' && !LOGO_TYPES.includes(file.type)) return 'errors.FILE_TYPE_NOT_ALLOWED'
  if (file.size > LOGO_MAX_BYTES) return 'errors.FILE_TOO_LARGE'
  return null
}
