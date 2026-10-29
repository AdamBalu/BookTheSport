import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'

import { AppConfigService } from './app-config.service'
import { ConfigSchema } from './schema'

@Module({
  imports: [ConfigModule.forRoot({ validationSchema: ConfigSchema })],
  providers: [AppConfigService],
  exports: [AppConfigService],
})
export class AppConfigModule {}
