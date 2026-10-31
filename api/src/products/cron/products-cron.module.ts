import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { DocumentsModule } from '../../documents/documents.module'
import { LoggingModule } from '../../logging/logging.module'
import { clsRootModule } from '../../prisma/cls-root'
import { PrismaModule } from '../../prisma/prisma.module'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { VoucherIssuer } from '../vouchers/voucher-issuer.service'
import { ProductsWorkTask } from './products-work.task'

/** The root module of the products worker: booted by `runTask` instead of `AppModule` (ADR-0057). */
@Module({
  imports: [
    clsRootModule({ mountMiddleware: false }),
    PrismaModule,
    AppConfigModule,
    LoggingModule,
    TenancyModule,
    DocumentsModule,
  ],
  providers: [VoucherIssuer, ProductsWorkTask],
})
export class ProductsCronModule {}
