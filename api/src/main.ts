import { INestApplication } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { NestExpressApplication } from '@nestjs/platform-express'
import { SwaggerModule } from '@nestjs/swagger'
import * as Sentry from '@sentry/node'

import { AppModule } from './app.module'
import { configureApp } from './app.setup'
import { AppConfigService } from './config/app-config.service'
import { HEALTH_PATH } from './health/health.controller'
import { CustomLogger } from './logging/logger.service'
import { createBffDocument } from './openapi'

const SENTRY_ENVIRONMENTS = ['production', 'stage']

const URL_ATTRIBUTES = ['url', 'url.full', 'http.url', 'http.target', 'http.route', 'url.path']
const QUERY_ATTRIBUTES = ['http.query', 'url.query']

const stripQuery = <T extends string | undefined>(url: T): T => (url?.split('?')[0] ?? url) as T

/** Span attributes that carry the request URL lose their query string; the query attributes are dropped. */
function stripUrlAttributes(data: Record<string, unknown>): void {
  for (const key of URL_ATTRIBUTES) {
    const value = data[key]
    if (typeof value === 'string') data[key] = stripQuery(value)
  }
  // undefined attributes are dropped when the event is serialized.
  for (const key of QUERY_ATTRIBUTES) data[key] = undefined
}

function enableSentry(app: INestApplication) {
  const { system, log } = app.get(AppConfigService)
  Sentry.init({
    enabled: SENTRY_ENVIRONMENTS.includes(system.env),
    dsn: log.sentryDSN,
    environment: system.env,
    tracesSampler: (ctx) => (ctx.normalizedRequest?.url?.split('?')[0] === HEALTH_PATH ? 0 : 0.1),
    sendDefaultPii: false,
    // NFR-11: query strings, bodies, headers and the user carry personal data; they never leave the process.
    beforeSend: (event) => {
      if (event.request) {
        event.request.url = stripQuery(event.request.url)
        delete event.request.query_string
        delete event.request.data
        delete event.request.cookies
        delete event.request.headers
      }
      for (const breadcrumb of event.breadcrumbs ?? []) {
        if (breadcrumb.data) stripUrlAttributes(breadcrumb.data)
      }
      delete event.user
      return event
    },
    beforeSendTransaction: (event) => {
      event.transaction = stripQuery(event.transaction)
      if (event.request) {
        event.request.url = stripQuery(event.request.url)
        delete event.request.query_string
      }
      for (const data of [event.contexts?.trace?.data, ...(event.spans ?? []).map((span) => span.data)]) {
        if (data) stripUrlAttributes(data)
      }
      return event
    },
  })
}

function enableBffSwagger(app: INestApplication) {
  SwaggerModule.setup('swagger', app, createBffDocument(app))
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: new CustomLogger() })

  enableSentry(app)

  app.enableCors()
  configureApp(app)

  enableBffSwagger(app)

  const { system } = app.get(AppConfigService)
  await app.listen(system.port, system.host)
}

void bootstrap()
