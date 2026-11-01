import { INestApplicationContext, Type } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'

import { CustomLogger } from '../../logging/logger.service'

export interface Task {
  run(): Promise<void>
}

/**
 * The cron entry mechanism (reference §8). Deviation: the task's own root module, not `AppModule`, so the api's
 * lifecycle hooks never run in a cron process (T6 review); and a failure is logged before the non-zero exit.
 */
export async function runTask<T extends Task>(rootModule: Type, token: Type<T>): Promise<void> {
  const logger = new CustomLogger()
  let application: INestApplicationContext | null = null

  try {
    application = await NestFactory.createApplicationContext(rootModule, { logger })

    const task = application.get(token)
    await task.run()

    await application.close()
    // No code: 0, unless the task set `process.exitCode` for an answer that is no failure (the import tool's refusals).
    process.exit()
  } catch (err: unknown) {
    logger.errorWithCapture({ message: 'Cron task failed', code: 'CRON_TASK_FAILED', task: token.name }, err)
    await application?.close()
    process.exit(1)
  }
}
