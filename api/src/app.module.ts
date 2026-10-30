import { Module } from '@nestjs/common'
import { APP_FILTER } from '@nestjs/core'
import { ClsPluginTransactional } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import { ClsModule } from 'nestjs-cls'

import { AuditModule } from './audit/audit.module'
import { AuthModule } from './auth/auth.module'
import { CentreModule } from './centre/centre.module'
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter'
import { AppConfigModule } from './config/app-config.module'
import { CustomerModule } from './customer/customer.module'
import { DocumentsModule } from './documents/documents.module'
import { FilesModule } from './files/files.module'
import { HealthModule } from './health/health.module'
import { LoggingModule } from './logging/logging.module'
import { PlatformModule } from './platform/platform.module'
import { PRISMA_CLIENT } from './prisma/prisma.client'
import { PrismaModule } from './prisma/prisma.module'
import { SiteModule } from './site/site.module'
import { StaffModule } from './staff/staff.module'
import { TenancyModule } from './tenancy/tenancy.module'

@Module({
  imports: [
    ClsModule.forRoot({
      global: true,
      middleware: { mount: true },
      plugins: [
        new ClsPluginTransactional({
          imports: [PrismaModule],
          adapter: new TransactionalAdapterPrisma({
            prismaInjectionToken: PRISMA_CLIENT,
            // ADR-0010: the per-request tenant transaction wraps whole handlers (design risk 3).
            defaultTxOptions: { timeout: 10_000, maxWait: 2_000 },
          }),
        }),
      ],
    }),
    PrismaModule,
    AppConfigModule,
    // LoggingModule before TenancyModule: the request log interceptor stays outside the tenant transaction.
    LoggingModule,
    TenancyModule,
    AuthModule,
    AuditModule,
    CentreModule,
    CustomerModule,
    DocumentsModule,
    FilesModule,
    HealthModule,
    PlatformModule,
    SiteModule,
    StaffModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
export class AppModule {}
