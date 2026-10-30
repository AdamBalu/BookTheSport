import { Injectable } from '@nestjs/common'

import { AppConfigService } from '../../config/app-config.service'
import { CustomLogger } from '../../logging/logger.service'
import { StaffService } from '../../staff/staff.service'
import { centreWebHosts } from '../../utils/web-origin.utils'
import { PlatformDb } from '../db/platform-db.service'

/**
 * Design §4 (ADR-0032 draft), the repair: every centre that is not deleted has its web hosts in the web client's
 * redirect and post-logout URIs. Centre create and every admin invitation ensure them too; this restores a URI lost
 * to a write outside the api (an admin editing the client in the console). Run by `src/cron/web-hosts-ensure.ts`.
 */
@Injectable()
export class WebHostsEnsureTask {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly staff: StaffService,
    private readonly config: AppConfigService,
    private readonly logger: CustomLogger,
  ) {}

  async run(): Promise<void> {
    const centres = await this.platformDb.run((tx) =>
      tx.centre.findMany({
        where: { deletedAt: null },
        select: { slug: true, customDomain: true },
        orderBy: { slug: 'asc' },
      }),
    )
    const baseDomains = this.config.tenancy.centreBaseDomains.map((domain) => domain.toLowerCase())
    const hosts = centres.flatMap((centre) => centreWebHosts(centre, baseDomains))
    await this.staff.registerCentreWebHosts(hosts)
    this.logger.log({ message: 'Centre web hosts ensured', code: 'WEB_HOSTS_ENSURED', centres: centres.length })
  }
}
