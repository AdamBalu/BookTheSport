import { Module } from '@nestjs/common'

import { AppConfigModule } from '../config/app-config.module'
import { AppConfigService } from '../config/app-config.service'
import { LoggingModule } from '../logging/logging.module'
import { TenancyModule } from '../tenancy/tenancy.module'
import { DocumentService } from './document.service'
import { DocumentBytes } from './document-bytes.service'
import { ImageMapper } from './image.mapper'
import { ImagePipeline } from './image-pipeline'
import { DocumentStore } from './store/document-store'
import { FilesystemDocumentStore } from './store/filesystem.driver'

/** Stored files (ADR-0025 draft): the image pipeline, the document store port and its v1 filesystem driver. */
@Module({
  imports: [AppConfigModule, LoggingModule, TenancyModule],
  providers: [
    DocumentBytes,
    DocumentService,
    ImageMapper,
    ImagePipeline,
    {
      provide: DocumentStore,
      useFactory: (config: AppConfigService) => new FilesystemDocumentStore(config.documentStore.dir),
      inject: [AppConfigService],
    },
  ],
  exports: [DocumentBytes, DocumentService, ImageMapper],
})
export class DocumentsModule {}
