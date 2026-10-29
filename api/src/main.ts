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

function enableSentry(app: INestApplication) {
  const { system, log } = app.get(AppConfigService)
  Sentry.init({
    enabled: SENTRY_ENVIRONMENTS.includes(system.env),
    dsn: log.sentryDSN,
    environment: system.env,
    tracesSampler: (ctx) => (ctx.normalizedRequest?.url?.split('?')[0] === HEALTH_PATH ? 0 : 0.1),
    sendDefaultPii: false,
    // NFR-11: query strings, bodies and the user carry personal data; they never leave the process.
    beforeSend: (event) => {
      if (event.request) {
        event.request.url = event.request.url?.split('?')[0]
        delete event.request.query_string
        delete event.request.data
        delete event.request.cookies
      }
      delete event.user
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
