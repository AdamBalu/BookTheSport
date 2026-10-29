import { HttpModule } from '@nestjs/axios'
import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { AppConfigService } from '../../config/app-config.service'
import { LoggingModule } from '../../logging/logging.module'
import { KeycloakAdminMapper } from './keycloak-admin.mapper'
import { KeycloakAdminService } from './keycloak-admin.service'
import { KeycloakAdminAuthService } from './keycloak-admin-auth.service'

/** Only the staff module may import it (dependency-cruiser `keycloak-admin-only-from-staff`). */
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
  providers: [KeycloakAdminAuthService, KeycloakAdminService, KeycloakAdminMapper],
  exports: [KeycloakAdminService],
})
export class KeycloakAdminModule {}
