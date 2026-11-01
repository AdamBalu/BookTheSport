import { Module } from '@nestjs/common'

import { PlatformDbModule } from '../../platform/db/platform-db.module'
import { SnapshotCoreModule } from '../../platform/snapshots/snapshot-core.module'
import { ImportDb } from './import-db.service'

@Module({
  imports: [PlatformDbModule, SnapshotCoreModule],
  providers: [ImportDb],
  exports: [ImportDb],
})
export class ImportDbModule {}
