import { Injectable, OnApplicationBootstrap } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'

import { TrialProvisioningRunner } from './trial-provisioning.runner'

/**
 * Trial design §1.3: at boot, provisioning signups past their deadline are failed (a restart mid-job never leaves a
 * half-made trial counted against the caps), then the queue starts on whatever still waits.
 */
@Injectable()
export class TrialProvisioningBootSweep implements OnApplicationBootstrap {
  constructor(
    private readonly cls: ClsService,
    private readonly runner: TrialProvisioningRunner,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.cls.run({ ifNested: 'override' }, () => this.runner.sweep())
    this.runner.kick()
  }
}
