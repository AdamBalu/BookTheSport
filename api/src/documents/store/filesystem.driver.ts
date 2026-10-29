import { randomUUID } from 'node:crypto'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'

import { assertStorageKey, DocumentStore } from './document-store'

/** Owner read/write, group read (a backup agent in the api's group), nothing for others. */
const DIR_MODE = 0o750
const FILE_MODE = 0o640
/** Windows cannot open a directory to fsync it; its rename is durable through NTFS's own journal. */
const CAN_SYNC_DIRECTORIES = process.platform !== 'win32'

/**
 * The v1 driver: one file per key under `rootDir` (`DOCUMENT_STORE_DIR`). A write goes to a temporary file in the
 * same directory, is flushed to disk and renamed into place, then the directory is flushed: a reader never sees a
 * half-written file, and a crash never leaves a committed Document row pointing at an empty one.
 */
export class FilesystemDocumentStore extends DocumentStore {
  private readonly rootDir: string

  constructor(rootDir: string) {
    super()
    this.rootDir = resolve(rootDir)
  }

  async put(key: string, bytes: Buffer): Promise<void> {
    const path = this.pathOf(key)
    const dir = dirname(path)
    // A centre's first file creates its directory: the root's new entry is flushed before anything goes into it.
    const created = await mkdir(dir, { recursive: true, mode: DIR_MODE })
    if (created) await this.syncDirectory(dirname(created))
    const temp = `${path}.${randomUUID()}.tmp`
    try {
      const handle = await open(temp, 'wx', FILE_MODE)
      try {
        await handle.writeFile(bytes)
        await handle.sync()
      } finally {
        await handle.close()
      }
      await rename(temp, path)
      await this.syncDirectory(dir)
    } catch (err) {
      await rm(temp, { force: true })
      throw err
    }
  }

  async open(key: string): Promise<Readable> {
    // Opened before streaming, so a missing file rejects here instead of failing a response half-way.
    const handle = await open(this.pathOf(key), 'r')
    return handle.createReadStream()
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathOf(key), { force: true })
  }

  /** Makes the rename itself durable (POSIX: the new directory entry is only on disk once the directory is). */
  private async syncDirectory(dir: string): Promise<void> {
    if (!CAN_SYNC_DIRECTORIES) return
    const handle = await open(dir, 'r')
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  }

  private pathOf(key: string): string {
    assertStorageKey(key)
    return join(this.rootDir, ...key.split('/'))
  }
}
