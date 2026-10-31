import { localYearOf } from './default-number-series'

/**
 * How long an issued document is kept (payments design §2.13), in calendar years after the year of issue. The safe
 * default for CZ; SK is the same until the accountant answers (§17). Pure: no Nest, no Prisma.
 */
const RETENTION_YEARS: Readonly<Record<'CZ' | 'SK', number>> = { CZ: 10, SK: 10 }

/** The last day to keep a document: the end of the 10th calendar year after its centre-local year of issue. */
export function retentionUntil(country: 'CZ' | 'SK', issuedAt: Date, timezone: string): Date {
  return new Date(Date.UTC(localYearOf(issuedAt, timezone) + RETENTION_YEARS[country], 11, 31))
}
