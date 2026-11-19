import { Module } from '@nestjs/common'

import { AuditModule } from '../../audit/audit.module'
import { AppConfigModule } from '../../config/app-config.module'
import { CustomerDataModule } from '../../customer-data/customer-data.module'
import { DocumentsModule } from '../../documents/documents.module'
import { LoggingModule } from '../../logging/logging.module'
import { clsRootModule } from '../../prisma/cls-root'
import { PrismaModule } from '../../prisma/prisma.module'
import { StaffModule } from '../../staff/staff.module'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { PlatformDbModule } from '../db/platform-db.module'
import { AccountErasureFinishTask } from './account-erasure-finish.task'
import { StaffRoleReconcileTask } from './staff-role-reconcile.task'
import { TrialLifecycleTask } from './trial-lifecycle.task'
import { WebHostsEnsureTask } from './web-hosts-ensure.task'

/**
 * The root module of the platform's cron tasks (`src/cron/`), instead of `AppModule`: booting the whole app would run
 * every lifecycle hook, e.g. `DataJobRunner` marking the running exports and restores of the live api `INTERRUPTED`.
 * It imports only what the tasks need; the snapshots module is deliberately not among them.
 */
@Module({
  imports: [
    clsRootModule({ mountMiddleware: false }),
    PrismaModule,
    AppConfigModule,
    LoggingModule,
    TenancyModule,
    PlatformDbModule,
    StaffModule,
    CustomerDataModule,
    AuditModule,
    DocumentsModule,
  ],
  providers: [AccountErasureFinishTask, StaffRoleReconcileTask, TrialLifecycleTask, WebHostsEnsureTask],
})
export class PlatformCronModule {}
