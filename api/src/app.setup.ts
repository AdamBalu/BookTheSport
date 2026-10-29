import { ValidationPipe } from '@nestjs/common'
import { NestExpressApplication } from '@nestjs/platform-express'
import { json, NextFunction, Request, Response } from 'express'

import { AppConfigService } from './config/app-config.service'
import { DETAILS_PATH, SITE_TAG } from './site/config'
import { centrePathPrefixMiddleware } from './tenancy/centre-path-prefix.middleware'

/**
 * Every JSON body keeps Express's 100 kB default except `PUT /site/details`: three texts of up to 50 000 characters, each
 * at most 3 bytes in UTF-8 (Czech diacritics take 2), about 450 kB plus the short fields.
 */
const SITE_DETAILS_ROUTE = `/${SITE_TAG}/${DETAILS_PATH}`
const SITE_DETAILS_BODY_LIMIT = '1mb'

/** The HTTP setup shared by `main.ts` and the e2e `createTestApp()`; call it before `listen()` / `init()`. */
export function configureApp(app: NestExpressApplication): void {
  const { tenancy } = app.get(AppConfigService)
  // ADR-0009: X-Forwarded-Host / X-Forwarded-For are honoured only behind a trusted proxy.
  app.set('trust proxy', tenancy.trustProxy)
  // A plain Express middleware, registered before Nest routing (design risk 1): never via MiddlewareConsumer.
  if (tenancy.pathPrefixEnabled) app.use(centrePathPrefixMiddleware)
  // Before Nest's own parsers (registered at init): a body parsed here is not parsed again. Wrapped, because Nest skips
  // its default JSON parser when it finds a layer named `jsonParser` anywhere, and every other route needs that one.
  const siteDetailsJson = json({ limit: SITE_DETAILS_BODY_LIMIT })
  app.use(SITE_DETAILS_ROUTE, (req: Request, res: Response, next: NextFunction) => {
    siteDetailsJson(req, res, next)
  })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
}
