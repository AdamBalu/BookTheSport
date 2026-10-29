import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { DocumentsModule } from '../documents/documents.module'

/**
 * The centre's look and public details (centre-look: TEN-2, TEN-6, ADM-3). A1 lands the skeleton; the look (A2) and the
 * details, photos and public site (A3) add their controllers and services here.
 */
@Module({
  imports: [AuditModule, DocumentsModule],
})
export class SiteModule {}
