import { readFileSync } from 'node:fs'
import { brotliDecompressSync } from 'node:zlib'

const HEADER_LENGTH = 48
const TABLE_DIRECTORY_OFFSET = 12
const CUSTOM_TAG_INDEX = 63
const CMAP_TAG_INDEX = 0
const GLYF_TAG_INDEX = 10
const LOCA_TAG_INDEX = 11
const NULL_TRANSFORM_GLYF = 3

const readBase128 = (bytes: Buffer, start: number) => {
  let value = 0
  let offset = start
  for (;;) {
    const byte = bytes.readUInt8(offset)
    offset += 1
    value = value * 128 + (byte & 0x7f)
    if ((byte & 0x80) === 0) return { value, offset }
  }
}

const cmapTable = (woff2: Buffer): Buffer => {
  const numTables = woff2.readUInt16BE(TABLE_DIRECTORY_OFFSET)
  let offset = HEADER_LENGTH
  let dataOffset = 0
  let cmap: { start: number; length: number } | null = null
  for (let index = 0; index < numTables; index += 1) {
    const flags = woff2.readUInt8(offset)
    offset += 1
    const tagIndex = flags & 0x3f
    if (tagIndex === CUSTOM_TAG_INDEX) offset += 4
    const transform = flags >> 6
    const original = readBase128(woff2, offset)
    offset = original.offset
    let length = original.value
    const isGlyfOrLoca = tagIndex === GLYF_TAG_INDEX || tagIndex === LOCA_TAG_INDEX
    if (isGlyfOrLoca ? transform !== NULL_TRANSFORM_GLYF : transform !== 0) {
      const transformed = readBase128(woff2, offset)
      offset = transformed.offset
      length = transformed.value
    }
    if (tagIndex === CMAP_TAG_INDEX) cmap = { start: dataOffset, length }
    dataOffset += length
  }
  if (!cmap) throw new Error('woff2 has no cmap table')
  const tables = brotliDecompressSync(woff2.subarray(offset))
  return tables.subarray(cmap.start, cmap.start + cmap.length)
}

const format4Covers = (table: Buffer, codePoint: number) => {
  const segments = table.readUInt16BE(6) / 2
  const endsAt = 14
  const startsAt = endsAt + segments * 2 + 2
  const deltasAt = startsAt + segments * 2
  const rangesAt = deltasAt + segments * 2
  for (let segment = 0; segment < segments; segment += 1) {
    const end = table.readUInt16BE(endsAt + segment * 2)
    const start = table.readUInt16BE(startsAt + segment * 2)
    if (codePoint < start || codePoint > end) continue
    const rangeOffset = table.readUInt16BE(rangesAt + segment * 2)
    if (rangeOffset === 0) return ((codePoint + table.readUInt16BE(deltasAt + segment * 2)) & 0xffff) !== 0
    return table.readUInt16BE(rangesAt + segment * 2 + rangeOffset + (codePoint - start) * 2) !== 0
  }
  return false
}

const format12Covers = (table: Buffer, codePoint: number) => {
  const groups = table.readUInt32BE(12)
  for (let group = 0; group < groups; group += 1) {
    const at = 16 + group * 12
    if (codePoint >= table.readUInt32BE(at) && codePoint <= table.readUInt32BE(at + 4)) return true
  }
  return false
}

export const woff2CodePoints = (path: string) => {
  const cmap = cmapTable(readFileSync(path))
  const subtables = Array.from({ length: cmap.readUInt16BE(2) }, (_, index) => cmap.readUInt32BE(4 + index * 8 + 4))
  return (codePoint: number) =>
    subtables.some((at) => {
      const table = cmap.subarray(at)
      const format = table.readUInt16BE(0)
      if (format === 4) return format4Covers(table, codePoint)
      if (format === 12) return format12Covers(table, codePoint)
      return false
    })
}
