import { Readable } from 'node:stream'

/**
 * `<centreId>/<documentId>.<ext>`, lower-case: the `document_storage_key_format` CHECK. Every driver asserts a key
 * against it before touching storage, so a key can never address anything outside its centre's folder.
 */
const STORAGE_KEY = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]{1,8}$/

export function assertStorageKey(key: string): void {
  if (!STORAGE_KEY.test(key)) throw new Error('The document storage key is malformed.')
}

/**
 * The document store port (ADR-0025 draft). Only `DocumentService` uses it (dependency-cruiser rule
 * `documents-store-private`). v1 has the filesystem driver; the object-storage driver comes with hosting (XC-18).
 */
export abstract class DocumentStore {
  /** Writes the bytes under `key`, replacing an existing file atomically. */
  abstract put(key: string, bytes: Buffer): Promise<void>

  /** The stored bytes as a stream; rejects when the file is missing. */
  abstract open(key: string): Promise<Readable>

  /** Removes the file; a missing file is not an error. */
  abstract delete(key: string): Promise<void>
}
