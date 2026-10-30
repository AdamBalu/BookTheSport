import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { parseManifest, SnapshotManifest } from '../snapshot-manifest'
import { assertSnapshotId, SnapshotStore } from './snapshot-store'

/** Owner only: an archive is encrypted, but its manifest names the centre. */
const DIR_MODE = 0o700
const FILE_MODE = 0o600

/**
 * The v1 driver: two files per snapshot directly under `rootDir` (`SNAPSHOT_STORE_DIR`). Each write goes to a temporary
 * file in the same directory, is flushed and renamed into place, like the document store's driver.
 */
export class FilesystemSnapshotStore extends SnapshotStore {
  private readonly rootDir: string

  constructor(rootDir: string) {
    super()
    this.rootDir = resolve(rootDir)
  }

  async put(manifest: SnapshotManifest, archive: Buffer): Promise<void> {
    await mkdir(this.rootDir, { recursive: true, mode: DIR_MODE })
    await this.write(this.archivePath(manifest.snapshotId), archive)
    await this.write(this.manifestPath(manifest.snapshotId), Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'))
  }

  async getManifest(snapshotId: string): Promise<SnapshotManifest | null> {
    try {
      return parseManifest(await readFile(this.manifestPath(snapshotId), 'utf8'))
    } catch (err: unknown) {
      // Structural, not `instanceof Error`: Node's fs errors may come from another realm (Jest's VM modules).
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') return null
      throw err
    }
  }

  getArchive(snapshotId: string): Promise<Buffer> {
    return readFile(this.archivePath(snapshotId))
  }

  async delete(snapshotId: string): Promise<void> {
    await rm(this.manifestPath(snapshotId), { force: true })
    await rm(this.archivePath(snapshotId), { force: true })
  }

  private async write(path: string, bytes: Buffer): Promise<void> {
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
    } catch (err) {
      await rm(temp, { force: true })
      throw err
    }
  }

  private archivePath(snapshotId: string): string {
    assertSnapshotId(snapshotId)
    return join(this.rootDir, `${snapshotId}.snapshot`)
  }

  private manifestPath(snapshotId: string): string {
    assertSnapshotId(snapshotId)
    return join(this.rootDir, `${snapshotId}.manifest.json`)
  }
}
