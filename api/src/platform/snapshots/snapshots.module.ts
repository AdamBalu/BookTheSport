import { Module } from '@nestjs/common'

import { PlatformDbModule } from '../db/platform-db.module'
import { DataJobBootSweep } from './data-job-boot-sweep'
import { RestoresController } from './restores.controller'
import { SnapshotCoreModule } from './snapshot-core.module'
import { SnapshotsController } from './snapshots.controller'

/** The platform routes over `SnapshotCoreModule`, and the sweep that only the api runs at boot. */
@Module({
  imports: [PlatformDbModule, SnapshotCoreModule],
  controllers: [SnapshotsController, RestoresController],
  providers: [DataJobBootSweep],
})
export class SnapshotsModule {}
