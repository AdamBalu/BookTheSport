import { Injectable } from '@nestjs/common'

import { ActorKind, CentreStatus } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { TenantTx } from '../db/import-db.service'

/** What a command did. Later commands add theirs. */
export type ImportAuditAction =
  'grant_check' | 'stage' | 'check' | 'commit' | `commit:${string}` | 'verify' | 'revert' | 'golive'

/** The entry `revert` writes before its restore. */
export const REVERT_STARTED = 'revert_started'

export interface ImportAuditScope {
  centreId: string
  batchId: string
  /**
   * The grantee (`LiveImportGrant`): the centre's own log shows which person from support did this. Null for `golive` and
   * `prelive`, which ask for no grant (design §2.1): naming the batch's grantee would say who acted without knowing it.
   */
  actorAccountId: string | null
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

  /** The command that creates the batch: no old values, so it reads as `ImportBatch.created`. */
  recordCreated(
    tx: TenantTx,
    scope: ImportAuditScope,
    action: ImportAuditAction,
    counts: Readonly<Record<string, number>>,
  ): Promise<void> {
    return this.audit.recordAs(
      tx,
      scope.centreId,
      { entityType: 'ImportBatch', entityId: scope.batchId, oldValues: null, newValues: { action, ...counts } },
      ActorKind.import,
      scope.actorAccountId,
    )
  }

  /** Plan, I8's note: the batch went on with a new grant. Two ids, no person's value; the actor is the new grantee. */
  recordGrantReplaced(tx: TenantTx, scope: ImportAuditScope, from: string, to: string): Promise<void> {
    return this.audit.recordAs(
      tx,
      scope.centreId,
      {
        entityType: 'ImportBatch',
        entityId: scope.batchId,
        oldValues: { supportGrantId: from },
        newValues: { action: 'grant_replaced', supportGrantId: to },
      },
      ActorKind.import,
      scope.actorAccountId,
    )
  }

  /**
   * Written before the restore, and it survives it, because the log is append-only and the restored batch no longer knows its
   * snapshot: a revert that stopped half way finds here what to restore again. An id, no person's value.
   */
  recordRevertStarted(tx: TenantTx, scope: ImportAuditScope, snapshotId: string): Promise<void> {
    return this.audit.recordAs(
      tx,
      scope.centreId,
      {
        entityType: 'ImportBatch',
        entityId: scope.batchId,
        oldValues: {},
        newValues: { action: REVERT_STARTED, snapshotId },
      },
      ActorKind.import,
      scope.actorAccountId,
    )
  }

  /**
   * Plan P10: the source's own entry, under the only import entity the audit log knows. No account: no grant is asked for,
   * because this reads nothing about a person.
   */
  recordSourceArchived(tx: TenantTx, centreId: string, sourceId: string, tombstones: number): Promise<void> {
    return this.audit.recordAs(
      tx,
      centreId,
      {
        entityType: 'ImportBatch',
        entityId: sourceId,
        oldValues: { archivedAt: null },
        newValues: { action: 'archive_source', tombstones },
      },
      ActorKind.import,
    )
  }

  /** Design §8.5: the centre's own status changed because of a batch, with the shape of the console's own entry. */
  recordCentreStatus(
    tx: TenantTx,
    scope: Omit<ImportAuditScope, 'batchId'>,
    from: CentreStatus,
    to: CentreStatus,
  ): Promise<void> {
    return this.audit.recordAs(
      tx,
      scope.centreId,
      { entityType: 'Centre', entityId: scope.centreId, oldValues: { status: from }, newValues: { status: to } },
      ActorKind.import,
      scope.actorAccountId,
    )
  }
}
