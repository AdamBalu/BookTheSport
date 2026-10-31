/**
 * The month's visits as a file for Excel in Czech (benefit-cards design §5.7): UTF-8 with a BOM, `;` between cells, a
 * decimal comma. No customer names (ERD Choice 80). Pure.
 */
import { csvFile, textCell } from '../../common/csv/csv-cell'

/** One visit: the local date and time and the court find it in the calendar. */
export interface VisitRow {
  /** `2026-10-31`, the centre's calendar. */
  date: string
  /** `23:30`, the centre's clock. */
  start: string
  activityName: string
  courtName: string
  providerName: string
  cards: number
  minutes: number
  remainderMinor: number
}

export type VisitsCsvLanguage = 'cs' | 'en'

const HEADERS: Record<VisitsCsvLanguage, readonly string[]> = {
  cs: ['Datum', 'Začátek', 'Aktivita', 'Kurt', 'Poskytovatel', 'Karty', 'Minuty', 'K doplacení'],
  en: ['Date', 'Start', 'Activity', 'Court', 'Provider', 'Cards', 'Minutes', 'Left to pay'],
}

const money = (minor: number): string => (minor / 100).toFixed(2).replace('.', ',')

/** The file's text: a header in the centre's language, then one row per visit, in the given order. */
export function toVisitsCsv(rows: readonly VisitRow[], language: VisitsCsvLanguage): string {
  const lines = rows.map((row) => [
    row.date,
    row.start,
    textCell(row.activityName),
    textCell(row.courtName),
    textCell(row.providerName),
    String(row.cards),
    String(row.minutes),
    money(row.remainderMinor),
  ])
  return csvFile([HEADERS[language], ...lines])
}
