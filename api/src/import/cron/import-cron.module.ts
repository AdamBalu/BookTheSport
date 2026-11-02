import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { DocumentsModule } from '../../documents/documents.module'
import { LoggingModule } from '../../logging/logging.module'
import { clsRootModule } from '../../prisma/cls-root'
import { PrismaModule } from '../../prisma/prisma.module'
import { ImportDbModule } from '../db/import-db.module'
import { ImportFilesModule } from '../files/import-files.module'
import { ImportPurgeTask } from './import-purge.task'

/** The root module of the import's daily purge: booted by `runTask` instead of `AppModule` (ADR-0057). */
@Module({
  imports: [
    clsRootModule({ mountMiddleware: false }),
    PrismaModule,
    AppConfigModule,
    LoggingModule,
    ImportDbModule,
    ImportFilesModule,
    DocumentsModule,
  ],
  providers: [ImportPurgeTask],
})
export class ImportCronModule {}
