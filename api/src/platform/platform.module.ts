import { Module } from '@nestjs/common'

import { AppConfigModule } from '../config/app-config.module'
import { IdentityModule } from '../identity/identity.module'
import { LoggingModule } from '../logging/logging.module'
import { StaffModule } from '../staff/staff.module'
import { PlatformCentresModule } from './centres/platform-centres.module'
import { StaffRoleReconcileTask } from './cron/staff-role-reconcile.task'
import { PlatformDbModule } from './db/platform-db.module'
import { PlatformActor } from './platform-actor.service'
import { PlatformMeController } from './platform-me.controller'
import { PlatformMeMapper } from './platform-me.mapper'
import { PlatformMeService } from './platform-me.service'
import { SnapshotsModule } from './snapshots/snapshots.module'

/**
 * The platform console's api (ADR-0030/0031 drafts): `@CentreScope('none')` + `Access.platformAdmin()` routes on
 * `PLATFORM_HOST`, on the `bts_platform` client, plus the platform's cron tasks (run by `src/cron/`). A leaf: outside
 * `src/platform/` only `AppModule` and the cron entries import it.
 */
@Module({
  imports: [
    AppConfigModule,
    IdentityModule,
    LoggingModule,
    PlatformDbModule,
    PlatformCentresModule,
    SnapshotsModule,
    StaffModule,
  ],
  controllers: [PlatformMeController],
  providers: [PlatformActor, PlatformMeMapper, PlatformMeService, StaffRoleReconcileTask],
})
export class PlatformModule {}
