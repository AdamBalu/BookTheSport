import { Injectable, OnApplicationBootstrap } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'

import { RestoreStatus, SnapshotStatus } from '../../../generated/prisma'
import { PlatformDb } from '../db/platform-db.service'
import { DataJobFailureEnum } from './snapshots.enum'

/**
 * The api's boot sweep. Only correct with a single replica, like ADR-0012: rows still `running` at boot belong to a
 * process that died and are marked failed (`INTERRUPTED`). It lives in `SnapshotsModule`, apart from the runner, because
 * the import CLI must never run it: it would kill a job of the running api (data migration design §8.3).
 */
@Injectable()
export class DataJobBootSweep implements OnApplicationBootstrap {
  constructor(
    private readonly cls: ClsService,
    private readonly platformDb: PlatformDb,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const finishedAt = new Date()
    const interrupted = { failureCode: DataJobFailureEnum.INTERRUPTED, finishedAt }
    await this.cls.run({ ifNested: 'override' }, () =>
      this.platformDb.run(async (tx) => {
        await tx.centreSnapshot.updateMany({
          where: { status: SnapshotStatus.running },
          data: { ...interrupted, status: SnapshotStatus.failed },
        })
        await tx.centreRestore.updateMany({
          where: { status: RestoreStatus.running },
          data: { ...interrupted, status: RestoreStatus.failed },
        })
      }),
    )
  }
}
