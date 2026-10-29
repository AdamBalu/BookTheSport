import { Module } from '@nestjs/common'

import { DocumentsModule } from '../documents/documents.module'
import { TenancyModule } from '../tenancy/tenancy.module'
import { FilesController } from './files.controller'

@Module({
  imports: [DocumentsModule, TenancyModule],
  controllers: [FilesController],
})
export class FilesModule {}
