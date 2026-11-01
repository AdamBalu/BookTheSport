import { Module } from '@nestjs/common'

import { AppConfigModule } from '../../config/app-config.module'
import { ImportFileStore } from './import-file.store'

@Module({
  imports: [AppConfigModule],
  providers: [ImportFileStore],
  exports: [ImportFileStore],
})
export class ImportFilesModule {}
