import { Module } from '@nestjs/common'

import { KeycloakAdminModule } from '../apis/keycloak-admin/keycloak-admin.module'
import { LoggingModule } from '../logging/logging.module'
import { UserAccountService } from './user-account.service'

/**
 * The identity mirror, shared by the customer and staff modules (design §9 T4/T5). It reads Keycloak users to repair a
 * stale mirror (platform-administration design §10 T6), the one Keycloak use outside the staff module.
 */
@Module({
  imports: [KeycloakAdminModule, LoggingModule],
  providers: [UserAccountService],
  exports: [UserAccountService],
})
export class IdentityModule {}
