import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { GatewayCredentialsService } from './gateway-credentials.service'
import { GatewaySecretCipher } from './gateway-secret.cipher'

/** Keeps the cipher's class out of every other file (dependency-cruiser `gateway-cipher-private`). */
@Module({
  imports: [AppConfigModule],
  providers: [GatewaySecretCipher, GatewayCredentialsService],
  exports: [GatewaySecretCipher, GatewayCredentialsService],
})
export class GatewayCredentialsModule {}
