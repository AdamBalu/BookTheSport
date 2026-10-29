import { INestApplication } from '@nestjs/common'
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger'

/** The BFF OpenAPI document: served at /swagger by main.ts, written to openapi.json by scripts/openapi-dump.ts. */
export function createBffDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder().setTitle('API').addBearerAuth().build()
  return SwaggerModule.createDocument(app, config, {
    ignoreGlobalPrefix: true,
    // Unique per operation: every controller shares the getAll/get/create/delete vocabulary.
    operationIdFactory: (controllerKey: string, methodKey: string) =>
      `${controllerKey.replace(/Controller$/, '')}_${methodKey}`,
  })
}
