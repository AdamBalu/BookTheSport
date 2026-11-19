import { Injectable } from '@nestjs/common'

/**
 * PLACEHOLDER (A5, trial plan batch 2): the real `TrialSampleWriter` is built on branch `trial-sample` (A3, trial design
 * §1.2 step 2) and replaces this file on merge. It writes nothing; only its signature is load-bearing.
 */
@Injectable()
export class TrialSampleWriter {
  private readonly calls: { centreId: string; ownerAccountId: string; now: Date }[] = []

  write(centreId: string, ownerAccountId: string, now: Date): Promise<void> {
    this.calls.push({ centreId, ownerAccountId, now })
    return Promise.resolve()
  }
}
