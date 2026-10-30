import { Module } from '@nestjs/common'

import { IdentityModule } from '../identity/identity.module'
import { PlatformCentresModule } from './centres/platform-centres.module'
import { PlatformDbModule } from './db/platform-db.module'
import { PlatformActor } from './platform-actor.service'
import { PlatformMeController } from './platform-me.controller'
import { PlatformMeMapper } from './platform-me.mapper'
import { PlatformMeService } from './platform-me.service'
import { SnapshotsModule } from './snapshots/snapshots.module'

/**
 * The platform console's api (ADR-0030/0031 drafts): `@CentreScope('none')` + `Access.platformAdmin()` routes on
 * `PLATFORM_HOST`, on the `bts_platform` client. A leaf: outside `src/platform/` only `AppModule` imports it.
 */
@Module({
  imports: [IdentityModule, PlatformDbModule, PlatformCentresModule, SnapshotsModule],
  controllers: [PlatformMeController],
  providers: [PlatformActor, PlatformMeMapper, PlatformMeService],
})
export class PlatformModule {}
