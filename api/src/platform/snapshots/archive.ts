import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

/** `BTSSNAP` + format version: an archive this api cannot read is refused before any decryption. */
const MAGIC = Buffer.from('BTSSNAP', 'ascii')
export const ARCHIVE_FORMAT_VERSION = 1
const CIPHER = 'aes-256-gcm'
const IV_BYTES = 12
const TAG_BYTES = 16

/**
 * The first line of every archive: what the unencrypted manifest also claims, but authenticated by the GCM tag. A
 * restore trusts the manifest only where it equals this record.
 */
export interface ArchiveMeta {
  kind: 'meta'
  snapshotId: string
  centreId: string
  schemaFingerprint: string
  /** The database clock when the export's REPEATABLE READ snapshot was taken. */
  createdAt: string
}

/** One NDJSON line of an archive. Rows are `row_to_json` of the source row (bigint and numeric as strings). */
export type ArchiveRecord =
  | ArchiveMeta
  | { kind: 'centre'; row: Record<string, unknown> }
  | { kind: 'account'; row: Record<string, unknown> }
  | { kind: 'row'; table: string; row: Record<string, unknown> }
  | { kind: 'document_bytes'; storageKey: string; data: string }
  | { kind: 'end'; counts: Record<string, number> }

/** Any failure to authenticate or parse an archive: a tampered file, another key, another format. */
export class ArchiveInvalidError extends Error {}

interface ArchiveKey {
  key: Buffer
  keyId: string
}

/**
 * Header `BTSSNAP | version (1 byte) | key id length (1 byte) | key id | IV (12 bytes)`, then the AES-256-GCM
 * ciphertext of the gzip NDJSON, then the 16-byte tag. The whole header is the GCM additional data, so a swapped key
 * id or version fails the tag too.
 */
function header(keyId: string, iv: Buffer): Buffer {
  const id = Buffer.from(keyId, 'utf8')
  return Buffer.concat([MAGIC, Buffer.from([ARCHIVE_FORMAT_VERSION, id.length]), id, iv])
}

export async function sealArchive(records: ArchiveRecord[], { key, keyId }: ArchiveKey): Promise<Buffer> {
  const plain = await gzipAsync(Buffer.from(records.map((r) => `${JSON.stringify(r)}\n`).join(''), 'utf8'))
  const iv = randomBytes(IV_BYTES)
  const head = header(keyId, iv)
  const cipher = createCipheriv(CIPHER, key, iv)
  cipher.setAAD(head)
  const body = Buffer.concat([cipher.update(plain), cipher.final()])
  return Buffer.concat([head, body, cipher.getAuthTag()])
}

/**
 * Decrypts and authenticates the whole archive in memory before any line is parsed: nothing unauthenticated is ever
 * used, and no plaintext touches a disk. Throws `ArchiveInvalidError` for anything but an intact archive of this key.
 */
export async function openArchive(archive: Buffer, { key, keyId }: ArchiveKey): Promise<ArchiveRecord[]> {
  const fixed = MAGIC.length + 2
  if (archive.length < fixed + IV_BYTES + TAG_BYTES || !archive.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new ArchiveInvalidError('The file is not a snapshot archive.')
  }
  if (archive[MAGIC.length] !== ARCHIVE_FORMAT_VERSION) {
    throw new ArchiveInvalidError('The snapshot archive has another format version.')
  }
  const idLength = archive[MAGIC.length + 1] ?? 0
  const headLength = fixed + idLength + IV_BYTES
  if (archive.length < headLength + TAG_BYTES) throw new ArchiveInvalidError('The snapshot archive is truncated.')
  if (archive.subarray(fixed, fixed + idLength).toString('utf8') !== keyId) {
    throw new ArchiveInvalidError('The snapshot archive was sealed with another key.')
  }
  const head = archive.subarray(0, headLength)
  let plain: Buffer
  try {
    const decipher = createDecipheriv(CIPHER, key, archive.subarray(fixed + idLength, headLength))
    decipher.setAAD(head)
    decipher.setAuthTag(archive.subarray(archive.length - TAG_BYTES))
    const body = archive.subarray(headLength, archive.length - TAG_BYTES)
    plain = await gunzipAsync(Buffer.concat([decipher.update(body), decipher.final()]))
  } catch {
    throw new ArchiveInvalidError('The snapshot archive failed authentication.')
  }
  try {
    return plain
      .toString('utf8')
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as ArchiveRecord)
  } catch {
    throw new ArchiveInvalidError('The snapshot archive is not valid NDJSON.')
  }
}
