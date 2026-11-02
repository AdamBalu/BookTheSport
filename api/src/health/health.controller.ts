import { Controller, Get, Inject } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { HealthCheck, HealthCheckService, HealthIndicatorResult } from '@nestjs/terminus'

import { Public } from '../auth/authentication/public.decorator'
import { ExtendedPrismaClient, PRISMA_CLIENT } from '../prisma/prisma.client'
import { CentreScope } from '../tenancy/centre-scope.decorator'
import { Needs } from '../tenancy/needs.decorator'

const HEALTH_TAG = 'health'
export const HEALTH_PATH = `/${HEALTH_TAG}`

// No centre, no tenant transaction, never rate limited (CentreThrottlerGuard skips scope `none`).
@CentreScope('none')
@ApiTags(HEALTH_TAG)
@Needs.core()
@Controller(HEALTH_TAG)
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    @Inject(PRISMA_CLIENT) private readonly main: ExtendedPrismaClient,
  ) {}

  @Get()
  @Public()
  @HealthCheck()
  check() {
    return this.health.check([() => this.ping('mainDatabase', () => this.main.$queryRaw`SELECT 1`)])
  }

  private async ping(key: string, query: () => Promise<unknown>): Promise<HealthIndicatorResult> {
    try {
      await query()
      return { [key]: { status: 'up' } }
    } catch {
      return { [key]: { status: 'down' } }
    }
  }
}
