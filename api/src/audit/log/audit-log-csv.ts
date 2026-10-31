import { csvFile, textCell } from '../../common/csv/csv-cell'

/** One row of the file (design §2.2): no customer name, by its absence from this shape. */
export interface AuditCsvRow {
  /** `2026-10-25 02:30:15`, the centre's clock. */
  time: string
  /** The staff member's name, else the actor's kind. */
  actor: string
  action: string
  objectType: string
  objectId: string
  customerNumber: string | null
  changes: readonly { field: string; from: string | null; to: string | null }[]
}

/** A technical file for an auditor (design §14.1 call 3), so its header is not translated. */
const HEADER = ['time', 'actor', 'action', 'objectType', 'objectId', 'customerNumber', 'changes']

const changesCell = (changes: AuditCsvRow['changes']): string =>
  changes.map(({ field, from, to }) => `${field}: ${from ?? ''} → ${to ?? ''}`).join(' | ')

/** The file's text: the header, then one line per row, in the given order. */
export function toAuditCsv(rows: readonly AuditCsvRow[]): string {
  return csvFile([
    HEADER,
    ...rows.map((row) => [
      row.time,
      textCell(row.actor),
      row.action,
      row.objectType,
      row.objectId,
      textCell(row.customerNumber ?? ''),
      textCell(changesCell(row.changes)),
    ]),
  ])
}
