import { SnapshotManifest } from '../snapshot-manifest'

/** A snapshot id is a uuid: every driver asserts it before touching storage, so it never addresses another file. */
const SNAPSHOT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function assertSnapshotId(snapshotId: string): void {
  if (!SNAPSHOT_ID.test(snapshotId)) throw new Error('The snapshot id is malformed.')
}

/**
 * The snapshot store port (ADR-0034 draft): `<snapshotId>.snapshot` (the encrypted archive) and
 * `<snapshotId>.manifest.json`, outside the document store. Only `SnapshotService` uses it (dependency-cruiser
 * `snapshot-store-private`); no route ever streams an archive (XC-20). v1 has the filesystem driver; object storage
 * comes with hosting (open question).
 */
export abstract class SnapshotStore {
  /** Writes the archive, then its manifest, each atomically: a manifest is only ever beside a complete archive. */
  abstract put(manifest: SnapshotManifest, archive: Buffer): Promise<void>

  /** The manifest as stored, or null when there is none (or it is unreadable). */
  abstract getManifest(snapshotId: string): Promise<SnapshotManifest | null>

  /** The encrypted archive; rejects when it is missing. */
  abstract getArchive(snapshotId: string): Promise<Buffer>

  /** Removes the manifest first, then the archive; missing files are not an error. */
  abstract delete(snapshotId: string): Promise<void>
}
