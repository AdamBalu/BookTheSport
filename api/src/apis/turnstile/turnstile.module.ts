import { HttpModule } from '@nestjs/axios'
import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { AppConfigService } from '../../config/app-config.service'
import { LoggingModule } from '../../logging/logging.module'
import { TurnstileService } from './turnstile.service'

/** Cloudflare Turnstile (trial design §2.5). Only the trials module imports it (dependency-cruiser). */
@Module({
  imports: [
    AppConfigModule,
    LoggingModule,
    HttpModule.registerAsync({
      imports: [AppConfigModule],
      useFactory: (configService: AppConfigService) => ({
        timeout: configService.http.timeout,
        // The verifier never redirects: a redirect could send the secret anywhere.
        maxRedirects: 0,
        // Never through an HTTP(S)_PROXY from the environment: the requests carry the secret.
        proxy: false,
      }),
      inject: [AppConfigService],
    }),
  ],
  providers: [TurnstileService],
  exports: [TurnstileService],
})
export class TurnstileModule {}
