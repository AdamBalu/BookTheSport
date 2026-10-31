import { Module } from '@nestjs/common'

import { AuthModule } from '../../auth/auth.module'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { AuditModule } from '../audit.module'
import { AuditLogController } from './audit-log.controller'
import { AuditLogMapper } from './audit-log.mapper'
import { AuditLogRepository } from './audit-log.repository'
import { AuditLogService } from './audit-log.service'

/** The read side of the audit log (ADM-5); `AuditModule` stays the write side every domain imports (design §4). */
@Module({
  imports: [AuthModule, TenancyModule, AuditModule],
  controllers: [AuditLogController],
  providers: [AuditLogService, AuditLogRepository, AuditLogMapper],
})
export class AuditLogModule {}
