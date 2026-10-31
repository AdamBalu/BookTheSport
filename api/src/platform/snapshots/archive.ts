import { createCipheriv, createDecipheriv, createHash, DecipherGCM, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { pipeline as pipelineCallback, Readable, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'

/** `BTSSNAP` + format version: an archive this api cannot read is refused before any decryption. */
const MAGIC = Buffer.from('BTSSNAP', 'ascii')
export const ARCHIVE_FORMAT_VERSION = 1
const CIPHER = 'aes-256-gcm'
const IV_BYTES = 12
const TAG_BYTES = 16
const NEWLINE = 0x0a
/** Lines reach gzip in batches of about this many characters: one zlib call per line would be very slow. */
const WRITE_BATCH = 64 * 1024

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

/** What the manifest records of a finished archive. */
interface SealedArchive {
  byteSize: number
  sha256: string
}

/**
 * Seals records to a stream as they come: gzip, then the cipher, then `sink`, with backpressure all the way, hashed on
 * the way out. Nothing but the current batch of lines stays in memory. The bytes have the shape of every earlier archive.
 */
export class ArchiveWriter {
  private readonly gzip = createGzip()
  private readonly hash = createHash('sha256')
  private readonly finished: Promise<void>
  private byteSize = 0
  private batch = ''

  constructor(sink: Writable, { key, keyId }: ArchiveKey) {
    const iv = randomBytes(IV_BYTES)
    const head = header(keyId, iv)
    const cipher = createCipheriv(CIPHER, key, iv)
    cipher.setAAD(head)
    const measured = (chunk: Buffer): Buffer => {
      this.hash.update(chunk)
      this.byteSize += chunk.length
      return chunk
    }
    this.finished = pipeline(
      this.gzip,
      cipher,
      async function* (body: AsyncIterable<Buffer>) {
        yield measured(head)
        for await (const chunk of body) yield measured(chunk)
        yield measured(cipher.getAuthTag())
      },
      sink,
    )
    // A failure surfaces in the next `write` or in `finish`; until then it must not count as unhandled.
    this.finished.catch(() => undefined)
  }

  async write(record: ArchiveRecord): Promise<void> {
    this.batch += `${JSON.stringify(record)}\n`
    if (this.batch.length >= WRITE_BATCH) await this.flush()
  }

  /** Ends the archive, waits until the sink has it all, and answers its size and hash. */
  async finish(): Promise<SealedArchive> {
    await this.flush()
    this.gzip.end()
    await this.finished
    return { byteSize: this.byteSize, sha256: this.hash.digest('hex') }
  }

  /** Gives up: the sink is destroyed, and what reached it is the caller's to discard. */
  async abort(): Promise<void> {
    this.gzip.destroy(new Error('The snapshot export was given up.'))
    await this.finished.catch(() => undefined)
  }

  private async flush(): Promise<void> {
    const batch = this.batch
    this.batch = ''
    if (batch.length > 0 && !this.gzip.write(batch)) {
      await Promise.race([once(this.gzip, 'drain'), this.finished])
    }
  }
}

/** The header's verdict once enough bytes are there: the decipher of the body and where the body starts. */
function openHeader(bytes: Buffer, { key, keyId }: ArchiveKey): { decipher: DecipherGCM; headLength: number } | null {
  const fixed = MAGIC.length + 2
  if (bytes.length < fixed) return null
  if (!bytes.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new ArchiveInvalidError('The file is not a snapshot archive.')
  }
  if (bytes[MAGIC.length] !== ARCHIVE_FORMAT_VERSION) {
    throw new ArchiveInvalidError('The snapshot archive has another format version.')
  }
  const idLength = bytes[MAGIC.length + 1] ?? 0
  const headLength = fixed + idLength + IV_BYTES
  if (bytes.length < headLength) return null
  if (bytes.subarray(fixed, fixed + idLength).toString('utf8') !== keyId) {
    throw new ArchiveInvalidError('The snapshot archive was sealed with another key.')
  }
  const decipher = createDecipheriv(CIPHER, key, bytes.subarray(fixed + idLength, headLength))
  decipher.setAAD(bytes.subarray(0, headLength))
  return { decipher, headLength }
}

/** The gzip bytes of an archive: always holds back the last bytes, which are the tag, and checks it at the very end. */
async function* decrypted(source: AsyncIterable<Uint8Array>, key: ArchiveKey): AsyncGenerator<Buffer> {
  let pending: Buffer = Buffer.alloc(0)
  let decipher: DecipherGCM | null = null
  for await (const chunk of source) {
    pending = pending.length === 0 ? Buffer.from(chunk) : Buffer.concat([pending, chunk])
    if (!decipher) {
      const opened = openHeader(pending, key)
      if (!opened) continue
      decipher = opened.decipher
      pending = pending.subarray(opened.headLength)
    }
    if (pending.length > TAG_BYTES) {
      const plain = decipher.update(pending.subarray(0, pending.length - TAG_BYTES))
      pending = pending.subarray(pending.length - TAG_BYTES)
      if (plain.length > 0) yield plain
    }
  }
  if (!decipher || pending.length < TAG_BYTES) throw new ArchiveInvalidError('The snapshot archive is truncated.')
  decipher.setAuthTag(pending)
  let last: Buffer
  try {
    last = decipher.final()
  } catch {
    throw new ArchiveInvalidError('The snapshot archive failed authentication.')
  }
  if (last.length > 0) yield last
}

function parseLine(line: Buffer): ArchiveRecord {
  try {
    return JSON.parse(line.toString('utf8')) as ArchiveRecord
  } catch {
    throw new ArchiveInvalidError('The snapshot archive is not valid NDJSON.')
  }
}

/**
 * The records of an archive, one line at a time. **What it yields is not authenticated until the loop ends:** the GCM
 * tag comes last, and a bad one throws `ArchiveInvalidError` there. So a caller may only count and check while reading,
 * or write inside a transaction that the throw rolls back. Stopping early proves nothing. The header's checks, a broken
 * gzip stream and a line that is no JSON throw the same error, usually sooner.
 */
export async function* readArchive(source: AsyncIterable<Uint8Array>, key: ArchiveKey): AsyncGenerator<ArchiveRecord> {
  const gunzip = createGunzip()
  // The callback form: a failure destroys `gunzip` with that error, and the loop below is what rethrows it.
  pipelineCallback(Readable.from(decrypted(source, key), { objectMode: false }), gunzip, () => undefined)
  let partial: Buffer[] = []
  try {
    for await (const chunk of gunzip as AsyncIterable<Buffer>) {
      let start = 0
      for (let end = chunk.indexOf(NEWLINE); end !== -1; end = chunk.indexOf(NEWLINE, start)) {
        partial.push(chunk.subarray(start, end))
        const line = Buffer.concat(partial)
        partial = []
        start = end + 1
        if (line.length > 0) yield parseLine(line)
      }
      if (start < chunk.length) partial.push(chunk.subarray(start))
    }
  } catch (err: unknown) {
    throw err instanceof ArchiveInvalidError
      ? err
      : new ArchiveInvalidError('The snapshot archive failed authentication.')
  }
  if (partial.length > 0) yield parseLine(Buffer.concat(partial))
}
