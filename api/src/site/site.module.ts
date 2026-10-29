import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { DocumentsModule } from '../documents/documents.module'
import { TenancyModule } from '../tenancy/tenancy.module'
import { SiteLookController } from './look/site-look.controller'
import { SiteLookMapper } from './look/site-look.mapper'
import { SiteLookService } from './look/site-look.service'

/**
 * The centre's look and public details (centre-look: TEN-2, TEN-6, ADM-3). A1 lands the skeleton; the look (A2) and the
 * details, photos and public site (A3) add their controllers and services here.
 */
@Module({
  imports: [AuditModule, AuthModule, DocumentsModule, TenancyModule],
  controllers: [SiteLookController],
  providers: [SiteLookService, SiteLookMapper],
})
export class SiteModule {}
