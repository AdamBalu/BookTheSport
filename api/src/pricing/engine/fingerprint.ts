/**
 * The PRC-7 fingerprint (pricing design §6.4): sha256 of the canonical JSON of `{ v: 1, currency, lines without
 * names, totalMinor }`. Customer-booking compares it at confirmation: equal fingerprints mean the same charge, line by line,
 * whatever a list, surcharge or add-on is called meanwhile.
 */
import { createHash } from 'node:crypto'

import type { Currency, QuoteLine } from './pricing.types'

/** The fingerprint's format version, hashed with it: a new format never matches an old fingerprint. */
const FINGERPRINT_VERSION = 1

/** JSON with object keys sorted at every level and instants as ISO strings: one text per value. */
function canonicalJson(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString())
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** A line without its display name (court-time lines have none). */
const unnamed = (line: QuoteLine): object => {
  if (line.kind === 'court_time') return line
  const { name: _name, ...rest } = line
  return rest
}

export function fingerprintOf(currency: Currency, lines: readonly QuoteLine[], totalMinor: number): string {
  const canonical = canonicalJson({ v: FINGERPRINT_VERSION, currency, lines: lines.map(unnamed), totalMinor })
  return createHash('sha256').update(canonical).digest('hex')
}
