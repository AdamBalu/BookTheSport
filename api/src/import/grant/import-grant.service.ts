import { Injectable } from '@nestjs/common'
import { isUUID } from 'class-validator'

import { activeSupportGrantWhere } from '../../auth/authorization/support-grant.reader'
import { ImportAudit } from '../audit/import-audit'
import { TenantTx } from '../db/import-db.service'
import { ImportRefusal } from '../refusal'

export interface LiveImportGrant {
  grantId: string
  /** The platform admin the centre admin approved: the actor of the batch's audit entries. */
  granteeAccountId: string
}

const notLive = () =>
  new ImportRefusal('GRANT_NOT_LIVE', 'No live support grant of this centre. The centre admin approves one in the app.')

/**
 * Data migration design §2.2 (XC-20): the operator handles the raw file, so every command that touches a centre's data
 * needs that centre admin's existing support grant. One answer for every reason, as the support reads give.
 */
@Injectable()
export class ImportGrantService {
  async assertLive(tx: TenantTx, centreId: string, grantId: string): Promise<LiveImportGrant> {
    if (!isUUID(grantId)) throw notLive()
    const grant = await tx.supportGrant.findFirst({
      where: { ...activeSupportGrantWhere(new Date()), id: grantId, centreId, granteeAccountId: { not: null } },
      select: { id: true, granteeAccountId: true },
    })
    if (!grant?.granteeAccountId) throw notLive()
    return { grantId: grant.id, granteeAccountId: grant.granteeAccountId }
  }

  /**
   * The gate of `check`, `commit`, `verify` and `revert`. A grant lasts at most 72 h and a migration uses one per working
   * session (design §2.2), so `--grant` lets a batch go on with a new one: live, of the same centre, and it replaces what
   * the batch holds, in the audit log too. Without it, the grant the batch holds.
   */
  async assertForBatch(
    tx: TenantTx,
    audit: ImportAudit,
    batch: { id: string; centreId: string; supportGrantId: string },
    requestedGrantId: string | null,
  ): Promise<LiveImportGrant> {
    const grant = await this.assertLive(tx, batch.centreId, requestedGrantId ?? batch.supportGrantId)
    if (grant.grantId !== batch.supportGrantId) {
      await tx.importBatch.update({ where: { id: batch.id }, data: { supportGrantId: grant.grantId } })
      await audit.recordGrantReplaced(
        tx,
        { centreId: batch.centreId, batchId: batch.id, actorAccountId: grant.granteeAccountId },
        batch.supportGrantId,
        grant.grantId,
      )
    }
    return grant
  }
}
