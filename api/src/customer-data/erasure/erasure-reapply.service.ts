import { Injectable } from '@nestjs/common'

import { KeycloakUserReader } from '../../apis/keycloak-admin/keycloak-user.reader'
import { DocumentService } from '../../documents/document.service'
import { AccountStep } from '../../identity/user-account.service'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { AccountErasureService } from './account-erasure.service'
import { ProfileErasureService } from './profile-erasure.service'

/** Profiles per tenant transaction, so a large centre never holds one open for long. */
const BATCH = 200
/** 200 erasures took 4.0–5.4 s on real PostgreSQL (T5), and a batch over the limit would fail the restore every time. */
const BATCH_TX = { timeout: 60_000 }
/** The subject of a nameless anchor (design §2.4): no Keycloak user has it, so Keycloak is not asked. */
const ANCHOR_SUBJECT_PREFIX = 'deleted:'

/**
 * Design §2.8: a restore brings erased people back from the archive, and `audit_log_entry` survives it, so the
 * `CustomerErasure` entries are the erasure log. Each named profile not anonymised now is erased again, with no second
 * entry, and the login rule runs for its account. A failure propagates: the caller keeps the centre suspended.
 */
@Injectable()
export class ErasureReapplyService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly erasure: ProfileErasureService,
    private readonly accounts: AccountErasureService,
    private readonly keycloakUsers: KeycloakUserReader,
    private readonly documents: DocumentService,
  ) {}

  /** Of the subjects given, those Keycloak has no user for. Never in a transaction; any other answer throws (503). */
  async erasedSubjects(subjects: readonly string[]): Promise<ReadonlySet<string>> {
    const erased = new Set<string>()
    for (const subject of subjects) {
      if (subject.startsWith(ANCHOR_SUBJECT_PREFIX) || !(await this.keycloakUsers.findUser(subject)))
        erased.add(subject)
    }
    return erased
  }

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
    const step: AccountStep = (fn) => this.tenantDb.run(centreId, fn)
    const now = new Date()
    for (let start = 0; start < survivors.length; start += BATCH) {
      const batch = survivors.slice(start, start + BATCH)
      const { storageKeys, accountIds } = await this.tenantDb.run(
        centreId,
        async (tx) => {
          const keys: string[] = []
          const accounts = new Set<string>()
          for (const id of batch) {
            const erased = await this.erasure.erase(tx, id, { kind: 'resume' }, now)
            keys.push(...(erased?.storageKeys ?? []))
            if (erased?.accountId) accounts.add(erased.accountId)
          }
          return { storageKeys: keys, accountIds: accounts }
        },
        BATCH_TX,
      )
      await this.documents.removeFiles(storageKeys)
      for (const accountId of accountIds) await this.accounts.afterProfileErased(step, accountId)
    }
    return survivors.length
  }
}
