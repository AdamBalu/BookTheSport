import { Module } from '@nestjs/common'
import { APP_INTERCEPTOR } from '@nestjs/core'

import { AppConfigModule } from '../config/app-config.module'
import { TenancyModule } from '../tenancy/tenancy.module'
import { CustomLogger } from './logger.service'
import { LoggingInterceptor } from './logging.interceptor'

@Module({
  imports: [AppConfigModule, TenancyModule],
  providers: [CustomLogger, { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor }],
  exports: [CustomLogger],
})
export class LoggingModule {}
