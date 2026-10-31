import { Module } from '@nestjs/common'

import { KeycloakAdminModule } from '../apis/keycloak-admin/keycloak-admin.module'
import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { CustomerModule } from '../customer/customer.module'
import { DocumentsModule } from '../documents/documents.module'
import { IdentityModule } from '../identity/identity.module'
import { LoggingModule } from '../logging/logging.module'
import { SettlementModule } from '../sales/settlement/settlement.module'
import { ConfigScope } from '../tenancy/config-scope'
import { TenancyModule } from '../tenancy/tenancy.module'
import { AccountErasureService } from './erasure/account-erasure.service'
import { CustomerErasureController } from './erasure/customer-erasure.controller'
import { CustomerErasureService } from './erasure/customer-erasure.service'
import { ErasureMapper } from './erasure/erasure.mapper'
import { ErasureReapplyService } from './erasure/erasure-reapply.service'
import { MeErasureController } from './erasure/me-erasure.controller'
import { ProfileErasureService } from './erasure/profile-erasure.service'
import { CustomerCsvMapper } from './export/customer-csv.mapper'
import { CustomerExportController } from './export/customer-export.controller'
import { CustomerListExportService } from './export/customer-list-export.service'
import { MeDataController } from './export/me-data.controller'
import { PersonalDataExportService } from './export/personal-data-export.service'
import { PersonalDataStepsModule } from './personal-data-steps.module'
import { RetentionController } from './retention/retention.controller'
import { RetentionMapper } from './retention/retention.mapper'
import { RetentionService } from './retention/retention.service'

/** GDPR-1, GDPR-2, GDPR-4, XC-16 (customer-data-gdpr design §4): the erasure core, the export and the retention job. */
@Module({
  imports: [
    AuditModule,
    AuthModule,
    CustomerModule,
    DocumentsModule,
    IdentityModule,
    KeycloakAdminModule,
    LoggingModule,
    PersonalDataStepsModule,
    SettlementModule,
    TenancyModule,
  ],
  controllers: [
    MeDataController,
    MeErasureController,
    CustomerExportController,
    CustomerErasureController,
    RetentionController,
  ],
  providers: [
    PersonalDataExportService,
    CustomerListExportService,
    CustomerCsvMapper,
    AccountErasureService,
    CustomerErasureService,
    ErasureMapper,
    ErasureReapplyService,
    ProfileErasureService,
    ConfigScope,
    RetentionService,
    RetentionMapper,
  ],
  // The hourly task finishes a login's removal (design §2.4), and the job and a restore run the login rule.
  exports: [AccountErasureService, ErasureReapplyService, ProfileErasureService],
})
export class CustomerDataModule {}
