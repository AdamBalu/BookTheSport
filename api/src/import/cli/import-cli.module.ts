import { Module } from '@nestjs/common'

import { AuditModule } from '../../audit/audit.module'
import { AppConfigModule } from '../../config/app-config.module'
import { DocumentsModule } from '../../documents/documents.module'
import { LoggingModule } from '../../logging/logging.module'
import { ModuleLiveModule } from '../../platform/centres/module-live.module'
import { SnapshotCoreModule } from '../../platform/snapshots/snapshot-core.module'
import { TrialAccessPort } from '../../platform/trials/trial-access.port'
import { clsRootModule } from '../../prisma/cls-root'
import { PrismaModule } from '../../prisma/prisma.module'
import { ImportAudit } from '../audit/import-audit'
import { CheckService } from '../check/check.service'
import { CommitService } from '../commit/commit.service'
import { ImportDbModule } from '../db/import-db.module'
import { ImportFilesModule } from '../files/import-files.module'
import { ImportedPdfs } from '../files/imported-pdfs'
import { GoliveService } from '../golive/golive.service'
import { PreliveService } from '../golive/prelive.service'
import { ImportGrantService } from '../grant/import-grant.service'
import { ReportService } from '../report/report.service'
import { IMPORT_STATUS_SETTLE_MS, RevertService, STATUS_SETTLE_MS } from '../revert/revert.service'
import { ArchiveSourceService } from '../source/archive-source'
import { StageService } from '../stage/stage.service'
import { StagingWriter } from '../stage/staging-writer'
import { VerifyService } from '../verify/verify.service'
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
    DocumentsModule,
    ModuleLiveModule,
  ],
  providers: [
    ImportAudit,
    ImportedPdfs,
    ImportGrantService,
    StagingWriter,
    StageService,
    ReportService,
    CheckService,
    CommitService,
    ArchiveSourceService,
    VerifyService,
    { provide: IMPORT_STATUS_SETTLE_MS, useValue: STATUS_SETTLE_MS },
    RevertService,
    GoliveService,
    PreliveService,
    ImportCliTask,
    TrialAccessPort,
  ],
})
export class ImportCliModule {}
