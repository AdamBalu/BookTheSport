import { Module } from '@nestjs/common'

import { AuthModule } from '../auth/auth.module'
import { TenancyModule } from '../tenancy/tenancy.module'
import { AuditService } from './audit.service'

/** The audit log (XC-26, ADR-0028 draft). */
@Module({
  imports: [AuthModule, TenancyModule],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
