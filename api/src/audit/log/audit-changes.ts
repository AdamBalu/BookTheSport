import { AuditChangeKindEnum } from './audit-log.enum'

/** One leaf that differs, with its path (`rows.0.priceMinor`), as the wire carries it. */
export interface FlatChange {
  field: string
  kind: AuditChangeKindEnum
  from: string | null
  to: string | null
}

interface FlatChanges {
  changes: FlatChange[]
  /** The leaves past the cap. */
  more: number
}

type JsonObject = Record<string, unknown>

/** Ids a reader filters by (`AuditChange.anchors`): the row's object already says them, so they never read as a change. */
const ANCHOR_FIELDS: ReadonlySet<string> = new Set(['customerProfileId', 'profileAId', 'profileBId'])
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2}))?$/

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const walksInto = (value: unknown): boolean =>
  isObject(value) || (Array.isArray(value) && value.some((item) => isObject(item) || Array.isArray(item)))

/** An object's or a list of objects' children by key; a list of plain values stays one leaf. */
const childrenOf = (value: unknown): JsonObject => (walksInto(value) ? { ...(value as object) } : {})

const leaf = (value: unknown): string | null => {
  if (value === undefined || value === null) return null
  if (Array.isArray(value)) return value.join(', ')
  return typeof value === 'string' ? value : JSON.stringify(value)
}

function kindOf(field: string, value: unknown): AuditChangeKindEnum {
  if (field.endsWith('Minor')) return AuditChangeKindEnum.MONEY
  if (typeof value === 'boolean') return AuditChangeKindEnum.BOOLEAN
  if (typeof value === 'string' && ISO_DATE.test(value)) return AuditChangeKindEnum.DATE
  return AuditChangeKindEnum.TEXT
}

/** Every differing leaf under `path`, in the key order of the stored values. */
function walk(path: string, from: unknown, to: unknown): FlatChange[] {
  if (!walksInto(from) && !walksInto(to)) {
    if (leaf(from) === leaf(to)) return []
    return [{ field: path, kind: kindOf(path, to ?? from), from: leaf(from), to: leaf(to) }]
  }
  const before = childrenOf(from)
  const after = childrenOf(to)
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => !ANCHOR_FIELDS.has(key))
    .flatMap((key) => walk(path === '' ? key : `${path}.${key}`, before[key], after[key]))
}

/**
 * Design §2.2, §13.6: a price list's values are whole grids, so this is the one place that turns stored values into a
 * row's leaf diffs, capped. A `null` side is a created or deleted entity: every leaf of the other side reads as a change.
 */
export function flattenChanges(oldValues: unknown, newValues: unknown, cap: number): FlatChanges {
  const all = walk('', oldValues ?? {}, newValues ?? {})
  return { changes: all.slice(0, cap), more: Math.max(0, all.length - cap) }
}
