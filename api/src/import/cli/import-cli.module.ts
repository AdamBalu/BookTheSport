import { Module } from '@nestjs/common'

import { AuditModule } from '../../audit/audit.module'
import { AppConfigModule } from '../../config/app-config.module'
import { LoggingModule } from '../../logging/logging.module'
import { SnapshotCoreModule } from '../../platform/snapshots/snapshot-core.module'
import { clsRootModule } from '../../prisma/cls-root'
import { PrismaModule } from '../../prisma/prisma.module'
import { ImportAudit } from '../audit/import-audit'
import { ImportDbModule } from '../db/import-db.module'
import { ImportFilesModule } from '../files/import-files.module'
import { ImportGrantService } from '../grant/import-grant.service'
import { StageService } from '../stage/stage.service'
import { StagingWriter } from '../stage/staging-writer'
import { ImportCliTask } from './import-cli.task'

/**
 * The tool's root module (data migration design §2.1, plan P6), booted by `runTask` instead of `AppModule`. Never
 * `SnapshotsModule`: its boot sweep would mark a job of the running api as interrupted (design §8.3).
 */
@Module({
  imports: [
    clsRootModule({ mountMiddleware: false }),
    PrismaModule,
    AppConfigModule,
    LoggingModule,
    AuditModule,
    SnapshotCoreModule,
    ImportDbModule,
    ImportFilesModule,
  ],
  providers: [ImportAudit, ImportGrantService, StagingWriter, StageService, ImportCliTask],
})
export class ImportCliModule {}
