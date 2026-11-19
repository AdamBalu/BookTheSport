import { createHash } from 'node:crypto'

/** `id(kind, n)`: the id of the `n`-th sample row of one kind. The seed's give fixed ids, a trial's derive from the centre. */
export type IdFactory = (kind: number, n: number) => string

const VERSION_5 = 0x50
const VARIANT_RFC = 0x80
const LOW_NIBBLE = 0x0f
const LOW_SIX_BITS = 0x3f

/** An RFC 9562 version 5 uuid: SHA-1 of the namespace uuid and the name, with the version and variant bits set. */
export function uuidV5(namespace: string, name: string): string {
  const hash = createHash('sha1')
    .update(Buffer.from(namespace.replaceAll('-', ''), 'hex'))
    .update(name, 'utf8')
    .digest()
  hash.writeUInt8((hash.readUInt8(6) & LOW_NIBBLE) | VERSION_5, 6)
  hash.writeUInt8((hash.readUInt8(8) & LOW_SIX_BITS) | VARIANT_RFC, 8)
  const hex = hash.subarray(0, 16).toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

/** A trial's ids: `uuidV5(centreId, "<kind>:<n>")`, the same on every run for one centre and apart from every other centre's. */
export const centreIds =
  (centreId: string): IdFactory =>
  (kind, n) =>
    uuidV5(centreId, `${String(kind)}:${String(n)}`)
