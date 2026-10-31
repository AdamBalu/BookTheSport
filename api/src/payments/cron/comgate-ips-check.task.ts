import { Inject, Injectable } from '@nestjs/common'

import { PaymentProvider } from '../../../generated/prisma'
import { AppConfigService } from '../../config/app-config.service'
import { CustomLogger } from '../../logging/logger.service'
import { gatewayOf, PAYMENT_GATEWAYS, PaymentGateways } from '../gateway/payment-gateway.port'

const sortedUnique = (sources: readonly string[]): string[] => [...new Set(sources.map((s) => s.trim()))].sort()

/**
 * Payments design §5.2, daily: logs an error when the sources Comgate publishes differ from `COMGATE_NOTIFY_IPS`. It
 * changes nothing: a security allow-list stays a deliberate operator action, and a push refused in the meantime only
 * costs the next reconcile poll. A list that can't be read rejects, so the scheduler sees the failed run.
 */
@Injectable()
export class ComgateIpsCheckTask {
  constructor(
    private readonly config: AppConfigService,
    private readonly logger: CustomLogger,
    @Inject(PAYMENT_GATEWAYS) private readonly gateways: PaymentGateways,
  ) {}

  async run(): Promise<void> {
    const published = sortedUnique(await gatewayOf(this.gateways, PaymentProvider.comgate).publishedSources())
    const configured = sortedUnique(this.config.comgate.notifyIps.split(','))
    if (published.join() === configured.join()) {
      this.logger.log({ message: 'The notification sources match', code: 'COMGATE_NOTIFY_IPS_MATCH' })
      return
    }
    this.logger.errorWithCapture({
      message: 'Comgate publishes other notification sources than COMGATE_NOTIFY_IPS holds. Nothing was changed.',
      code: 'COMGATE_NOTIFY_IPS_CHANGED',
      published,
      configured,
    })
  }
}
