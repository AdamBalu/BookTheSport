import { Module } from '@nestjs/common'
import { APP_FILTER } from '@nestjs/core'

import { AuditModule } from './audit/audit.module'
import { AuditLogModule } from './audit/log/audit-log.module'
import { AuthModule } from './auth/auth.module'
import { BenefitCardsModule } from './benefit-cards/benefit-cards.module'
import { BookingModule } from './booking/booking.module'
import { CatalogueModule } from './catalogue/catalogue.module'
import { CentreModule } from './centre/centre.module'
import { CompanyModule } from './centre/company/company.module'
import { CreditSettingsModule } from './centre/credit-settings/credit-settings.module'
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter'
import { AppConfigModule } from './config/app-config.module'
import { CustomerModule } from './customer/customer.module'
import { CustomerDataModule } from './customer-data/customer-data.module'
import { CustomerDeskModule } from './customer-desk/customer-desk.module'
import { DocumentsModule } from './documents/documents.module'
import { FilesModule } from './files/files.module'
import { HealthModule } from './health/health.module'
import { LoggingModule } from './logging/logging.module'
import { PaymentsModule } from './payments/payments.module'
import { PlatformModule } from './platform/platform.module'
import { PricingModule } from './pricing/pricing.module'
import { clsRootModule } from './prisma/cls-root'
import { PrismaModule } from './prisma/prisma.module'
import { ProductsModule } from './products/products.module'
import { SalesModule } from './sales/sales.module'
import { SiteModule } from './site/site.module'
import { StaffModule } from './staff/staff.module'
import { TenancyModule } from './tenancy/tenancy.module'

@Module({
  imports: [
    clsRootModule({ mountMiddleware: true }),
    PrismaModule,
    AppConfigModule,
    // LoggingModule before TenancyModule: the request log interceptor stays outside the tenant transaction.
    LoggingModule,
    TenancyModule,
    AuthModule,
    AuditModule,
    AuditLogModule,
    BenefitCardsModule,
    BookingModule,
    CatalogueModule,
    CentreModule,
    CompanyModule,
    CreditSettingsModule,
    PaymentsModule,
    CustomerModule,
    CustomerDataModule,
    CustomerDeskModule,
    DocumentsModule,
    FilesModule,
    HealthModule,
    PlatformModule,
    PricingModule,
    ProductsModule,
    SalesModule,
    SiteModule,
    StaffModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
export class AppModule {}
