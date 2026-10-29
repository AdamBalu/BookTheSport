import { isAxiosError } from 'axios'

import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

const PHOTO_CODES = ['FILE_TYPE_NOT_ALLOWED', 'FILE_TOO_LARGE', 'IMAGE_TOO_SMALL', 'PHOTO_ORDER_MISMATCH'] as const
const PAYLOAD_TOO_LARGE = 413

// A refused photo says what the file must be (type, size, 800 px), a refused order that it was re-read; a body-less
// 413 (a proxy's) is still "too large".
export const photoErrorKey = (error: unknown) => {
  const code = apiErrorCode(error)
  const known = PHOTO_CODES.find((photoCode) => photoCode === code)
  if (known) return `siteDetails.photos.error.${known}`
  if (code === null && isAxiosError(error) && error.response?.status === PAYLOAD_TOO_LARGE) {
    return 'siteDetails.photos.error.FILE_TOO_LARGE'
  }
  return errorMessageKey(error)
}
