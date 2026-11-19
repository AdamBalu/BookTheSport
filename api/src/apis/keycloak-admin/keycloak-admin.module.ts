import { HttpModule } from '@nestjs/axios'
import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { AppConfigService } from '../../config/app-config.service'
import { LoggingModule } from '../../logging/logging.module'
import { KeycloakAdminMapper } from './keycloak-admin.mapper'
import { KeycloakAdminService } from './keycloak-admin.service'
import { KeycloakAdminAuthService } from './keycloak-admin-auth.service'
import { KeycloakTrialAccounts } from './keycloak-trial-accounts'
import { KeycloakUserEraser } from './keycloak-user.eraser'
import { KeycloakUserReader } from './keycloak-user.reader'

/**
 * Only the staff module may import it, the identity mirror for `KeycloakUserReader`, customer data for
 * `KeycloakUserEraser`, and the trials module for `KeycloakTrialAccounts` (dependency-cruiser).
 */
@Module({
  imports: [
    AppConfigModule,
    LoggingModule,
    HttpModule.registerAsync({
      imports: [AppConfigModule],
      useFactory: (configService: AppConfigService) => ({
        baseURL: `${configService.keycloakAdmin.baseUrl}/admin/realms/${encodeURIComponent(configService.keycloakAdmin.realm)}`,
        timeout: configService.http.timeout,
        maxRedirects: configService.http.maxRedirects,
        // Never through an HTTP(S)_PROXY from the environment: the requests carry the service-account token.
        proxy: false,
      }),
      inject: [AppConfigService],
    }),
  ],
  providers: [
    KeycloakAdminAuthService,
    KeycloakAdminService,
    KeycloakAdminMapper,
    KeycloakUserReader,
    KeycloakUserEraser,
    KeycloakTrialAccounts,
  ],
  exports: [KeycloakAdminService, KeycloakUserReader, KeycloakUserEraser, KeycloakTrialAccounts],
})
export class KeycloakAdminModule {}
