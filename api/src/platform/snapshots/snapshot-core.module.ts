import { Module } from '@nestjs/common'

import { AuditModule } from '../../audit/audit.module'
import { AppConfigModule } from '../../config/app-config.module'
import { CustomerDataModule } from '../../customer-data/customer-data.module'
import { DocumentsModule } from '../../documents/documents.module'
import { IdentityModule } from '../../identity/identity.module'
import { LoggingModule } from '../../logging/logging.module'
import { TestMoneyWalkModule } from '../../payments/gateway-account/test-money-walk.module'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { PlatformDbModule } from '../db/platform-db.module'
import { PlatformActor } from '../platform-actor.service'
import { TrialAccessPort } from '../trials/trial-access.port'
import { DataJobRunner } from './data-job.runner'
import { RestoreService } from './restore.service'
import { SNAPSHOT_STORE_PROVIDER, SnapshotService } from './snapshot.service'
import { SnapshotsMapper } from './snapshots.mapper'

/**
 * Single-centre export and restore (ADR-0034 draft) without routes or the boot sweep: catalog-driven archives in their
 * own store, an in-process runner. What the import CLI may boot (data migration plan P6).
 */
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
    TestMoneyWalkModule,
  ],
  providers: [
    DataJobRunner,
    PlatformActor,
    RestoreService,
    SNAPSHOT_STORE_PROVIDER,
    SnapshotService,
    SnapshotsMapper,
    TrialAccessPort,
  ],
  exports: [DataJobRunner, PlatformActor, RestoreService, SnapshotService],
})
export class SnapshotCoreModule {}
