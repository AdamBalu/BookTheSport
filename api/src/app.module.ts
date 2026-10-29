import { Module } from '@nestjs/common'
import { APP_FILTER } from '@nestjs/core'
import { ClsPluginTransactional } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import { ClsModule } from 'nestjs-cls'

import { AuthModule } from './auth/auth.module'
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter'
import { AppConfigModule } from './config/app-config.module'
import { DemoModule } from './demo/demo.module'
import { HealthModule } from './health/health.module'
import { LoggingModule } from './logging/logging.module'
import { PRISMA_CLIENT } from './prisma/prisma.client'
import { PrismaModule } from './prisma/prisma.module'

@Module({
  imports: [
    ClsModule.forRoot({
      global: true,
      middleware: { mount: true },
      plugins: [
        new ClsPluginTransactional({
          imports: [PrismaModule],
          adapter: new TransactionalAdapterPrisma({
            prismaInjectionToken: PRISMA_CLIENT,
          }),
        }),
      ],
    }),
    PrismaModule,
    AppConfigModule,
    LoggingModule,
    AuthModule,
    DemoModule,
    HealthModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
export class AppModule {}
