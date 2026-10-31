import { closeSync, createReadStream, fstatSync, openSync, readSync } from 'node:fs'
import { crc32, createInflateRaw } from 'node:zlib'

import { AdaptError } from './profile'

const END_RECORD_MAX_BYTES = 22 + 65_535
const END_SIGNATURE = Buffer.from([0x50, 0x4b, 0x05, 0x06])
const ENTRY_SIGNATURE = 0x02014b50
const ENTRY_HEADER_SIZE = 46
const LOCAL_SIGNATURE = 0x04034b50
const LOCAL_HEADER_SIZE = 30
const STORED = 0
const DEFLATED = 8
/** An XLSX is mostly repeated XML; far past this ratio it is no export but a file built to fill the disk. */
const MAX_UNPACK_RATIO = 8

interface ZipEntry {
  method: number
  crc: number
  compressedSize: number
  dataOffset: number
}

const readAt = (fd: number, position: number, length: number): Buffer => {
  const buffer = Buffer.alloc(length)
  if (position < 0 || readSync(fd, buffer, 0, length, position) !== length) {
    throw new Error('Past the end of the file.')
  }
  return buffer
}

/** The central directory: the only place a streamed zip states its sizes. */
const readEntries = (fd: number): ZipEntry[] => {
  const { size } = fstatSync(fd)
  const tailLength = Math.min(size, END_RECORD_MAX_BYTES)
  const tail = readAt(fd, size - tailLength, tailLength)
  const start = tail.lastIndexOf(END_SIGNATURE)
  if (start === -1) {
    throw new Error('No end record.')
  }
  const count = tail.readUInt16LE(start + 10)
  const directory = readAt(fd, tail.readUInt32LE(start + 16), tail.readUInt32LE(start + 12))
  const entries: ZipEntry[] = []
  let at = 0
  for (let index = 0; index < count; index += 1) {
    if (directory.readUInt32LE(at) !== ENTRY_SIGNATURE) {
      throw new Error('Bad directory entry.')
    }
    const localOffset = directory.readUInt32LE(at + 42)
    const local = readAt(fd, localOffset, LOCAL_HEADER_SIZE)
    if (local.readUInt32LE(0) !== LOCAL_SIGNATURE) {
      throw new Error('Bad local header.')
    }
    entries.push({
      method: directory.readUInt16LE(at + 10),
      crc: directory.readUInt32LE(at + 16),
      compressedSize: directory.readUInt32LE(at + 20),
      dataOffset: localOffset + LOCAL_HEADER_SIZE + local.readUInt16LE(26) + local.readUInt16LE(28),
    })
    const variable = directory.readUInt16LE(at + 28) + directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32)
    at += ENTRY_HEADER_SIZE + variable
  }
  return entries
}

/** Unpacks one entry against the budget and its checksum. The bytes go nowhere. */
const verifyEntry = async (path: string, entry: ZipEntry, budget: { left: number }): Promise<void> => {
  if (entry.method !== STORED && entry.method !== DEFLATED) {
    throw new Error('Unknown compression.')
  }
  let crc = 0
  if (entry.compressedSize > 0) {
    const raw = createReadStream(path, { start: entry.dataOffset, end: entry.dataOffset + entry.compressedSize - 1 })
    const data = entry.method === DEFLATED ? raw.pipe(createInflateRaw()) : raw
    raw.on('error', (err) => data.destroy(err))
    for await (const chunk of data as AsyncIterable<Buffer>) {
      budget.left -= chunk.length
      if (budget.left < 0) {
        throw new AdaptError('FILE_TOO_LARGE', 'Over the budget.')
      }
      crc = crc32(chunk, crc)
    }
  }
  if (crc !== entry.crc) {
    throw new Error('Checksum mismatch.')
  }
}

/**
 * Reads the whole zip once before the stream reader sees it. That reader waits forever on a zip cut short or damaged,
 * because the failing entry's error reaches nothing it listens to; and it unpacks sheets to the temp folder, so a file
 * built to unpack without end must stop here. Messages name the file only.
 */
export const verifyWorkbook = async (path: string, name: string, maxBytes: number): Promise<void> => {
  const fd = openSync(path, 'r')
  try {
    const budget = { left: maxBytes * MAX_UNPACK_RATIO }
    for (const entry of readEntries(fd)) {
      await verifyEntry(path, entry, budget)
    }
  } catch (err) {
    if (err instanceof AdaptError) {
      throw new AdaptError(err.code, `${name} unpacks to more than the limit allows.`)
    }
    throw new AdaptError('SOURCE_UNREADABLE', `${name} is not a readable workbook.`)
  } finally {
    closeSync(fd)
  }
}
