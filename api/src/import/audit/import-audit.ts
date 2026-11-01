import { Injectable } from '@nestjs/common'

import { ActorKind } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { TenantTx } from '../db/import-db.service'

/** What a command did. Later commands add theirs. */
export type ImportAuditAction = 'grant_check'

export interface ImportAuditScope {
  centreId: string
  batchId: string
  /** The grantee (`LiveImportGrant`): the centre's own log shows which person from support did this. */
  actorAccountId: string
}

/**
 * Data migration design §2.2, §10.3: one entry per batch and step, in the step's transaction, in the centre's own audit log.
 * Counts only, so an entry can never hold a row of a source: the type allows nothing else.
 */
@Injectable()
export class ImportAudit {
  constructor(private readonly audit: AuditService) {}

  record(
    tx: TenantTx,
    scope: ImportAuditScope,
    action: ImportAuditAction,
    counts: Readonly<Record<string, number>>,
  ): Promise<void> {
    return this.audit.recordAs(
      tx,
      scope.centreId,
      // Empty old values read as a change of the batch: only the command that creates one has none.
      { entityType: 'ImportBatch', entityId: scope.batchId, oldValues: {}, newValues: { action, ...counts } },
      ActorKind.import,
      scope.actorAccountId,
    )
  }
}
