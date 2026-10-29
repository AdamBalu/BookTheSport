import { randomUUID } from 'node:crypto'
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'

import { assertStorageKey, DocumentStore } from './document-store'

/**
 * The v1 driver: one file per key under `rootDir` (`DOCUMENT_STORE_DIR`). A write goes to a temporary file in the
 * same directory and is renamed into place, so a reader never sees a half-written file.
 */
export class FilesystemDocumentStore extends DocumentStore {
  private readonly rootDir: string

  constructor(rootDir: string) {
    super()
    this.rootDir = resolve(rootDir)
  }

  async put(key: string, bytes: Buffer): Promise<void> {
    const path = this.pathOf(key)
    await mkdir(dirname(path), { recursive: true })
    const temp = `${path}.${randomUUID()}.tmp`
    try {
      await writeFile(temp, bytes, { flag: 'wx' })
      await rename(temp, path)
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

  private pathOf(key: string): string {
    assertStorageKey(key)
    return join(this.rootDir, ...key.split('/'))
  }
}
