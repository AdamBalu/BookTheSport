import { BillingDocumentKind, Prisma } from '../../../generated/prisma'
import { localPartsOf } from '../../catalogue/availability/local-time'

const DEFAULT_PATTERNS: Readonly<Record<BillingDocumentKind, string>> = {
  [BillingDocumentKind.receipt]: 'D{YYYY}-{NNNNN}',
  [BillingDocumentKind.invoice]: 'F{YYYY}-{NNNN}',
  [BillingDocumentKind.credit_note]: 'O{YYYY}-{NNNN}',
}

/** The calendar year at this instant in the centre's time zone. */
export const localYearOf = (instant: Date, timezone: string): number =>
  Number(localPartsOf(instant, timezone).date.slice(0, 4))

/**
 * The three series every centre starts with (payments design §2.10). Written in `PlatformCentresService.create`'s
 * transaction and by the seed; the backfill migration wrote the same rows for the centres that existed before it.
 */
export function defaultNumberSeriesRows(
  centreId: string,
  year: number,
  updatedBy: string | null = null,
): Prisma.NumberSeriesCreateManyInput[] {
  return Object.values(BillingDocumentKind).map((kind) => ({
    centreId,
    kind,
    pattern: DEFAULT_PATTERNS[kind],
    year,
    startNumber: 1,
    nextNumber: 1,
    updatedBy,
  }))
}
