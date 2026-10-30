import type { TFunction } from 'i18next'
import type { BookingHoverDto } from 'src/api/model'

// §7.3 seam: rows later cards add to the hover card (credit, a pass), each a label and its value from the summary.
// Empty in v1 (D1).
export type HoverRow = { key: string; label: (t: TFunction) => string; value: (summary: BookingHoverDto) => string }

export const hoverRows: readonly HoverRow[] = []
