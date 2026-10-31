import { centreToday, daysBetween } from 'src/utils/localTime'

import type { MyDocumentStatusDto } from 'src/api/model'

const EXPIRING_WITHIN_DAYS = 14

export type DocumentStatusTone = 'valid' | 'expiring' | 'expired'

// `validUntil` is a centre-local day and still counts on that day, so "within 14 days" runs on the centre's calendar.
export const documentStatusTone = (status: MyDocumentStatusDto, timeZone: string): DocumentStatusTone => {
  if (status.expired) return 'expired'
  if (status.validUntil === null) return 'valid'
  return daysBetween(centreToday(timeZone), status.validUntil) <= EXPIRING_WITHIN_DAYS ? 'expiring' : 'valid'
}
