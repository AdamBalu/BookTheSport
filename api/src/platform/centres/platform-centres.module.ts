import { Module } from '@nestjs/common'

import { AuditModule } from '../../audit/audit.module'
import { AuthModule } from '../../auth/auth.module'
import { AppConfigModule } from '../../config/app-config.module'
import { IdentityModule } from '../../identity/identity.module'
import { LoggingModule } from '../../logging/logging.module'
import { StaffModule } from '../../staff/staff.module'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { PlatformDbModule } from '../db/platform-db.module'
import { PlatformActor } from '../platform-actor.service'
import { CentreFactory } from './centre-factory'
import { CentreModulesMapper } from './centre-modules.mapper'
import { CentreModulesService } from './centre-modules.service'
import { ModuleLiveModule } from './module-live.module'
import { PlatformCentreMapper } from './platform-centre.mapper'
import { PlatformCentresController } from './platform-centres.controller'
import { PlatformCentresService } from './platform-centres.service'

/** PLT-1 / PLT-2: centre management in the platform console (design §7). */
@Module({
  imports: [
    AppConfigModule,
    AuditModule,
    AuthModule,
    IdentityModule,
    LoggingModule,
    ModuleLiveModule,
    PlatformDbModule,
    StaffModule,
    TenancyModule,
  ],
  controllers: [PlatformCentresController],
  providers: [
    CentreFactory,
    CentreModulesMapper,
    CentreModulesService,
    PlatformActor,
    PlatformCentreMapper,
    PlatformCentresService,
  ],
  exports: [CentreFactory, PlatformCentresService],
})
export class PlatformCentresModule {}
