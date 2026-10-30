import { DynamicModule } from '@nestjs/common'
import { ClsPluginTransactional } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import { ClsModule } from 'nestjs-cls'

import { PRISMA_CLIENT } from './prisma.client'
import { PrismaModule } from './prisma.module'

/**
 * The global CLS module with the Prisma transactional plugin: the HTTP app mounts its middleware, a cron task's
 * application context does not (it has no requests).
 */
export const clsRootModule = (options: { mountMiddleware: boolean }): DynamicModule =>
  ClsModule.forRoot({
    global: true,
    middleware: { mount: options.mountMiddleware },
    plugins: [
      new ClsPluginTransactional({
        imports: [PrismaModule],
        adapter: new TransactionalAdapterPrisma({
          prismaInjectionToken: PRISMA_CLIENT,
          // ADR-0010: the per-request tenant transaction wraps whole handlers (design risk 3).
          defaultTxOptions: { timeout: 10_000, maxWait: 2_000 },
        }),
      }),
    ],
  })
