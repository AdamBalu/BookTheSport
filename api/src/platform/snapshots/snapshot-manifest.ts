/**
 * `<snapshotId>.manifest.json` beside each archive, unencrypted (design §6): what a restore checks before it opens the
 * archive, readable in any database (the job row is optional). Aggregates only: no personal data.
 */
export interface SnapshotManifest {
  snapshotId: string
  formatVersion: number
  keyId: string
  centreId: string
  slug: string
  name: string
  schemaFingerprint: string
  /** Rows per tenant table, plus `centre` (1) and `identity_user_account` (referenced accounts). */
  counts: Record<string, number>
  /** Of the encrypted archive. */
  byteSize: number
  sha256: string
  createdAt: string
}

const isRecordOfNumbers = (value: unknown): value is Record<string, number> =>
  typeof value === 'object' &&
  value !== null &&
  Object.values(value).every((n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)

/** The manifest as stored, or null when the JSON does not have the manifest's shape. */
export function parseManifest(json: string): SnapshotManifest | null {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const m = value as Record<string, unknown>
  const strings = ['snapshotId', 'keyId', 'centreId', 'slug', 'name', 'schemaFingerprint', 'sha256', 'createdAt']
  if (!strings.every((key) => typeof m[key] === 'string')) return null
  if (typeof m.formatVersion !== 'number' || typeof m.byteSize !== 'number' || !isRecordOfNumbers(m.counts)) {
    return null
  }
  return m as unknown as SnapshotManifest
}
