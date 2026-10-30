import { Injectable } from '@nestjs/common'
import { AxiosRequestConfig } from 'axios'

import { AuthService } from '../../auth/auth.service'
import { AppConfigService } from '../../config/app-config.service'
import { CustomLogger } from '../../logging/logger.service'

/** The service-account token of `bookthesport-api-admin` (client_credentials, ADR-0017 draft). */
@Injectable()
export class KeycloakAdminAuthService extends AuthService {
  constructor(
    logger: CustomLogger,
    private readonly appConfigService: AppConfigService,
  ) {
    super(logger)
  }

  get config(): AxiosRequestConfig {
    const { baseUrl, realm, clientId, clientSecret } = this.appConfigService.keycloakAdmin
    return {
      method: 'post',
      url: `${baseUrl}/realms/${encodeURIComponent(realm)}/protocol/openid-connect/token`,
      // Form-encoded, as the token endpoint requires.
      data: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
      timeout: this.appConfigService.http.timeout,
      // A deadline for the whole token request (`timeout` bounds an idle socket only); the getter runs per request.
      signal: AbortSignal.timeout(this.appConfigService.http.timeout),
      maxRedirects: this.appConfigService.http.maxRedirects,
      // Never through an HTTP(S)_PROXY from the environment: the body holds the client secret.
      proxy: false,
    }
  }

  readonly provider = 'Keycloak admin'
}
