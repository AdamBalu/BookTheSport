import { Injectable } from '@nestjs/common'

import { CentreRestore, CentreSnapshot, RestoreStatus, SnapshotKind, SnapshotStatus } from '../../../generated/prisma'
import { CentreRestoreDto, CentreSnapshotDto } from './snapshots.dto'
import { DataJobFailureEnum, RestoreStatusEnum, SnapshotKindEnum, SnapshotStatusEnum } from './snapshots.enum'

const KINDS: Record<SnapshotKind, SnapshotKindEnum> = {
  [SnapshotKind.manual]: SnapshotKindEnum.MANUAL,
  [SnapshotKind.pre_restore]: SnapshotKindEnum.PRE_RESTORE,
  [SnapshotKind.pre_import]: SnapshotKindEnum.PRE_IMPORT,
}

const SNAPSHOT_STATUSES: Record<SnapshotStatus, SnapshotStatusEnum> = {
  [SnapshotStatus.running]: SnapshotStatusEnum.RUNNING,
  [SnapshotStatus.ready]: SnapshotStatusEnum.READY,
  [SnapshotStatus.failed]: SnapshotStatusEnum.FAILED,
  [SnapshotStatus.expired]: SnapshotStatusEnum.EXPIRED,
}

const RESTORE_STATUSES: Record<RestoreStatus, RestoreStatusEnum> = {
  [RestoreStatus.running]: RestoreStatusEnum.RUNNING,
  [RestoreStatus.completed]: RestoreStatusEnum.COMPLETED,
  [RestoreStatus.failed]: RestoreStatusEnum.FAILED,
}

const FAILURES = new Map<string, DataJobFailureEnum>(Object.values(DataJobFailureEnum).map((code) => [code, code]))

/** A stored failure code this api version does not know reads as INTERNAL rather than leaking free text. */
const toFailure = (code: string | null): DataJobFailureEnum | null =>
  code === null ? null : (FAILURES.get(code) ?? DataJobFailureEnum.INTERNAL)

/** BigInt never leaves the service layer raw: an archive size beyond 2^53 bytes is not representable. */
const toByteSize = (size: bigint | null): number | null => {
  if (size === null) return null
  const n = Number(size)
  if (!Number.isSafeInteger(n)) throw new Error('The snapshot size exceeds the safe integer range.')
  return n
}

@Injectable()
export class SnapshotsMapper {
  mapCentreSnapshotToDto(snapshot: CentreSnapshot): CentreSnapshotDto {
    return {
      id: snapshot.id,
      kind: KINDS[snapshot.kind],
      status: SNAPSHOT_STATUSES[snapshot.status],
      byteSize: toByteSize(snapshot.byteSize),
      createdAt: snapshot.createdAt,
      finishedAt: snapshot.finishedAt,
      expiresAt: snapshot.expiresAt,
      failureCode: toFailure(snapshot.failureCode),
    }
  }

  mapArrayCentreSnapshotToDto(snapshots: CentreSnapshot[]): CentreSnapshotDto[] {
    return snapshots.map((snapshot) => this.mapCentreSnapshotToDto(snapshot))
  }

  mapCentreRestoreToDto(restore: CentreRestore): CentreRestoreDto {
    return {
      id: restore.id,
      centreId: restore.centreId,
      snapshotId: restore.snapshotId,
      status: RESTORE_STATUSES[restore.status],
      failureCode: toFailure(restore.failureCode),
      createdAt: restore.createdAt,
      finishedAt: restore.finishedAt,
    }
  }
}
