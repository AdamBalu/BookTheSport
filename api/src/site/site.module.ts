import { Module } from '@nestjs/common'

import { MapTilesModule } from '../apis/map-tiles/map-tiles.module'
import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { DocumentsModule } from '../documents/documents.module'
import { LoggingModule } from '../logging/logging.module'
import { ProductsModule } from '../products/products.module'
import { TenancyModule } from '../tenancy/tenancy.module'
import { SiteDetailsController } from './details/site-details.controller'
import { SiteDetailsMapper } from './details/site-details.mapper'
import { SiteDetailsService } from './details/site-details.service'
import { SiteLookController } from './look/site-look.controller'
import { SiteLookMapper } from './look/site-look.mapper'
import { SiteLookService } from './look/site-look.service'
import { SitePhotosController } from './photos/site-photos.controller'
import { SitePhotosMapper } from './photos/site-photos.mapper'
import { SitePhotosService } from './photos/site-photos.service'
import { PublicSiteController } from './public/public-site.controller'
import { PublicSiteMapper } from './public/public-site.mapper'
import { PublicSiteService } from './public/public-site.service'
import { SiteController } from './site.controller'
import { SiteService } from './site.service'
import { SiteScope } from './site-scope'

/**
 * The centre's look and public details (centre-look: TEN-2, TEN-6, ADM-3). A1 lands the skeleton; the look (A2) and the
 * details, photos and public site (A3) add their controllers and services here.
 */
@Module({
  imports: [AuditModule, AuthModule, DocumentsModule, LoggingModule, MapTilesModule, ProductsModule, TenancyModule],
  controllers: [SiteController, SiteLookController, SiteDetailsController, SitePhotosController, PublicSiteController],
  providers: [
    SiteService,
    SiteLookService,
    SiteLookMapper,
    SiteScope,
    SiteDetailsService,
    SiteDetailsMapper,
    SitePhotosService,
    SitePhotosMapper,
    PublicSiteService,
    PublicSiteMapper,
  ],
})
export class SiteModule {}
