import { HttpModule } from '@nestjs/axios'
import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { AppConfigService } from '../../config/app-config.service'
import { ComgateGateway } from './comgate.gateway'
import { ComgateMapper } from './comgate.mapper'

/** Every answer of the API used here is a small JSON object or a short method list. */
const MAX_ANSWER_BYTES = 1024 * 1024

/** Only the payments modules bind it to the port (dependency-cruiser `comgate-behind-port`). */
@Module({
  imports: [
    AppConfigModule,
    HttpModule.registerAsync({
      imports: [AppConfigModule],
      useFactory: (configService: AppConfigService) => ({
        baseURL: configService.comgate.apiUrl,
        // A redirect could carry the merchant's Basic credentials anywhere.
        maxRedirects: 0,
        maxContentLength: MAX_ANSWER_BYTES,
        // Never through an HTTP(S)_PROXY from the environment: the requests carry the merchant's secret.
        proxy: false,
      }),
      inject: [AppConfigService],
    }),
  ],
  providers: [ComgateGateway, ComgateMapper],
  exports: [ComgateGateway],
})
export class ComgateModule {}
