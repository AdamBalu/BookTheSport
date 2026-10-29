import { ValidationPipe } from '@nestjs/common'
import { NestExpressApplication } from '@nestjs/platform-express'

import { AppConfigService } from './config/app-config.service'
import { centrePathPrefixMiddleware } from './tenancy/centre-path-prefix.middleware'

/** The HTTP setup shared by `main.ts` and the e2e `createTestApp()`; call it before `listen()` / `init()`. */
export function configureApp(app: NestExpressApplication): void {
  const { tenancy } = app.get(AppConfigService)
  // ADR-0009: X-Forwarded-Host / X-Forwarded-For are honoured only behind a trusted proxy.
  app.set('trust proxy', tenancy.trustProxy)
  // A plain Express middleware, registered before Nest routing (design risk 1): never via MiddlewareConsumer.
  if (tenancy.pathPrefixEnabled) app.use(centrePathPrefixMiddleware)
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
}
