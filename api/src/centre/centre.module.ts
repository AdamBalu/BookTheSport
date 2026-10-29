import { Module } from '@nestjs/common'

import { AppConfigModule } from '../config/app-config.module'
import { DocumentsModule } from '../documents/documents.module'
import { SiteLookMapper } from '../site/look/site-look.mapper'
import { TenancyModule } from '../tenancy/tenancy.module'
import { CentreContextController } from './centre-context.controller'
import { CentreContextMapper } from './centre-context.mapper'
import { CentreContextService } from './centre-context.service'

@Module({
  imports: [AppConfigModule, DocumentsModule, TenancyModule],
  controllers: [CentreContextController],
  providers: [CentreContextService, CentreContextMapper, SiteLookMapper],
})
export class CentreModule {}
