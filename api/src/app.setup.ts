import { ValidationPipe } from '@nestjs/common'
import { NestExpressApplication } from '@nestjs/platform-express'

import { AppConfigService } from './config/app-config.service'
import { centrePathPrefixMiddleware } from './tenancy/centre-path-prefix.middleware'

/**
 * Express's default is 100 kB. The largest JSON body is `PUT /site/details`: three texts of up to 50 000 characters,
 * each at most 3 bytes in UTF-8 (Czech diacritics take 2), about 450 kB plus the short fields.
 */
const JSON_BODY_LIMIT = '1mb'

/** The HTTP setup shared by `main.ts` and the e2e `createTestApp()`; call it before `listen()` / `init()`. */
export function configureApp(app: NestExpressApplication): void {
  const { tenancy } = app.get(AppConfigService)
  // ADR-0009: X-Forwarded-Host / X-Forwarded-For are honoured only behind a trusted proxy.
  app.set('trust proxy', tenancy.trustProxy)
  // A plain Express middleware, registered before Nest routing (design risk 1): never via MiddlewareConsumer.
  if (tenancy.pathPrefixEnabled) app.use(centrePathPrefixMiddleware)
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
}
