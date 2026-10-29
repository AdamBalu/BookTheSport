import { INestApplication } from '@nestjs/common'
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger'

import { ErrorDto } from './common/dto/error.dto'

/** The BFF OpenAPI document: served at /swagger by main.ts, written to openapi.json by scripts/openapi-dump.ts. */
export function createBffDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder().setTitle('API').addBearerAuth().build()
  return SwaggerModule.createDocument(app, config, {
    ignoreGlobalPrefix: true,
    // ADR-0014: every error answers ErrorDto, so clients get its schema even where no handler documents it.
    extraModels: [ErrorDto],
    // Unique per operation: every controller shares the getAll/get/create/delete vocabulary.
    operationIdFactory: (controllerKey: string, methodKey: string) =>
      `${controllerKey.replace(/Controller$/, '')}_${methodKey}`,
  })
}
