import { Module } from '@nestjs/common'

import { AuditModule } from '../../audit/audit.module'
import { AppConfigModule } from '../../config/app-config.module'
import { CustomerDataModule } from '../../customer-data/customer-data.module'
import { DocumentsModule } from '../../documents/documents.module'
import { IdentityModule } from '../../identity/identity.module'
import { LoggingModule } from '../../logging/logging.module'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { PlatformDbModule } from '../db/platform-db.module'
import { PlatformActor } from '../platform-actor.service'
import { DataJobRunner } from './data-job.runner'
import { RestoreService } from './restore.service'
import { RestoresController } from './restores.controller'
import { SNAPSHOT_STORE_PROVIDER, SnapshotService } from './snapshot.service'
import { SnapshotsController } from './snapshots.controller'
import { SnapshotsMapper } from './snapshots.mapper'

/** Single-centre export and restore (ADR-0034 draft): catalog-driven archives in their own store, an in-process runner. */
@Module({
  imports: [
    AppConfigModule,
    AuditModule,
    CustomerDataModule,
    DocumentsModule,
    IdentityModule,
    LoggingModule,
    PlatformDbModule,
    TenancyModule,
  ],
  controllers: [SnapshotsController, RestoresController],
  providers: [DataJobRunner, PlatformActor, RestoreService, SNAPSHOT_STORE_PROVIDER, SnapshotService, SnapshotsMapper],
})
export class SnapshotsModule {}
