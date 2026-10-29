import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'

import { AppConfigService } from './app-config.service'
import { ConfigSchema } from './schema'

@Module({
  // Under ENV=test (test/config/.env.test, loaded by the e2e and openapi:dump scripts) a developer's api/.env is
  // never read: the tests run on their own config only.
  imports: [ConfigModule.forRoot({ validationSchema: ConfigSchema, ignoreEnvFile: process.env.ENV === 'test' })],
  providers: [AppConfigService],
  exports: [AppConfigService],
})
export class AppConfigModule {}
