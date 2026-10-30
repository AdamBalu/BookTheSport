import { Injectable } from '@nestjs/common'
import { buffer } from 'node:stream/consumers'

import { DocumentStore } from './store/document-store'

/**
 * The narrow byte-level door into the document store for the platform's snapshot export and restore (ADR-0034 draft),
 * so `documents-store-private` holds. Keyed by the Document row's `storageKey` (`<centreId>/<id>.<ext>`, asserted by
 * the store): a restore writes the bytes before their rows exist, and a platform step cannot read a row through
 * `TenantDb`. No transaction, no centre context: the caller owns both.
 */
@Injectable()
export class DocumentBytes {
  constructor(private readonly store: DocumentStore) {}

  /** The stored bytes; rejects when the file is missing. */
  async read(storageKey: string): Promise<Buffer> {
    return buffer(await this.store.open(storageKey))
  }

  /** Whether a file is stored under the key (a restore removes only the files it added). */
  async exists(storageKey: string): Promise<boolean> {
    try {
      ;(await this.store.open(storageKey)).destroy()
      return true
    } catch {
      return false
    }
  }

  /** An atomic put: a reader never sees a half-written file. */
  write(storageKey: string, bytes: Buffer): Promise<void> {
    return this.store.put(storageKey, bytes)
  }

  /** A missing file is not an error. */
  delete(storageKey: string): Promise<void> {
    return this.store.delete(storageKey)
  }
}
