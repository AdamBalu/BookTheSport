import { Injectable } from '@nestjs/common'

import { DocumentService } from '../../documents/document.service'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { ProfileErasureService } from './profile-erasure.service'

/** Profiles per tenant transaction, so a large centre never holds one open for long. */
const BATCH = 200

/**
 * Design §2.8: a restore brings erased people back from the archive, and `audit_log_entry` survives it, so the
 * `CustomerErasure` entries are the erasure log. Each named profile not anonymised now is erased again, with no second
 * entry. A failure propagates: the caller keeps the centre suspended.
 */
@Injectable()
export class ErasureReapplyService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly erasure: ProfileErasureService,
    private readonly documents: DocumentService,
  ) {}

  /** Returns how many profiles (survivors) were erased again. */
  async reapply(centreId: string): Promise<number> {
    const survivors = await this.tenantDb.run(centreId, async (tx) => {
      const entries = await tx.auditLogEntry.findMany({
        where: { entityType: 'CustomerErasure' },
        select: { entityId: true },
        distinct: ['entityId'],
        orderBy: { entityId: 'asc' },
      })
      const profiles = await tx.customerProfile.findMany({
        where: { id: { in: entries.map((entry) => entry.entityId) }, anonymisedAt: null },
        select: { id: true, mergedIntoId: true },
      })
      // A named duplicate merged in the restored state goes with its survivor: the erasure took them together.
      return [...new Set(profiles.map((profile) => profile.mergedIntoId ?? profile.id))]
    })
    const now = new Date()
    for (let start = 0; start < survivors.length; start += BATCH) {
      const batch = survivors.slice(start, start + BATCH)
      const storageKeys = await this.tenantDb.run(centreId, async (tx) => {
        const keys: string[] = []
        for (const id of batch) {
          const erased = await this.erasure.erase(tx, id, { kind: 'resume' }, now)
          keys.push(...(erased?.storageKeys ?? []))
        }
        return keys
      })
      await this.documents.removeFiles(storageKeys)
    }
    return survivors.length
  }
}
