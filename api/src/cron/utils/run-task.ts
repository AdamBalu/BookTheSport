import { INestApplicationContext, Type } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'

import { AppModule } from '../../app.module'
import { CustomLogger } from '../../logging/logger.service'

export interface Task {
  run(): Promise<void>
}

export async function runTask<T extends Task>(token: Type<T>): Promise<void> {
  let application: INestApplicationContext | null = null

  try {
    application = await NestFactory.createApplicationContext(AppModule, { logger: new CustomLogger() })

    const task = application.get(token)
    await task.run()

    await application.close()
    process.exit(0)
  } catch {
    await application?.close()
    process.exit(1)
  }
}
