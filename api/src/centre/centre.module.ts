import { Module } from '@nestjs/common'

import { TenancyModule } from '../tenancy/tenancy.module'
import { CentreContextController } from './centre-context.controller'
import { CentreContextMapper } from './centre-context.mapper'
import { CentreContextService } from './centre-context.service'

@Module({
  imports: [TenancyModule],
  controllers: [CentreContextController],
  providers: [CentreContextService, CentreContextMapper],
})
export class CentreModule {}
