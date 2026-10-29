import { Module } from '@nestjs/common'

import { KeycloakAdminModule } from '../apis/keycloak-admin/keycloak-admin.module'
import { AuthModule } from '../auth/auth.module'
import { AppConfigModule } from '../config/app-config.module'
import { IdentityModule } from '../identity/identity.module'
import { LoggingModule } from '../logging/logging.module'
import { TenancyModule } from '../tenancy/tenancy.module'
import { StaffController } from './staff.controller'
import { StaffMapper } from './staff.mapper'
import { StaffService } from './staff.service'

/**
 * ADM-2 staff management (design §6). PLT-1 will reuse `StaffService.invite` for a centre's first admin: it adds
 * `exports: [StaffService]` then (not exported now, knip would flag it).
 */
@Module({
  imports: [AppConfigModule, AuthModule, IdentityModule, KeycloakAdminModule, LoggingModule, TenancyModule],
  controllers: [StaffController],
  providers: [StaffService, StaffMapper],
})
export class StaffModule {}
