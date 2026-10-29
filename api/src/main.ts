import { INestApplication, ValidationPipe } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { NestExpressApplication } from '@nestjs/platform-express'
import { SwaggerModule } from '@nestjs/swagger'
import * as Sentry from '@sentry/node'

import { AppModule } from './app.module'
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
  })
}

function enableBffSwagger(app: INestApplication) {
  SwaggerModule.setup('swagger', app, createBffDocument(app))
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: new CustomLogger() })

  enableSentry(app)

  app.enableCors()
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))

  enableBffSwagger(app)

  const { system } = app.get(AppConfigService)
  await app.listen(system.port, system.hostname)
}

void bootstrap()
