import { Injectable } from '@nestjs/common'

import { ClosureImpact, ClosureWindow } from './closure-impact.port'

/**
 * The default `CLOSURE_IMPACT` binding (design §1.1): no booking table exists yet, so no closure affects a booking. It
 * answers 0 truthfully and does nothing; customer-booking replaces it in `closure-impact.module.ts`.
 */
@Injectable()
export class NoBookingsClosureImpact implements ClosureImpact {
  countAffected(): Promise<number> {
    return Promise.resolve(0)
  }

  countAffectedMany(_tx: unknown, windows: ClosureWindow[]): Promise<number[]> {
    return Promise.resolve(windows.map(() => 0))
  }

  closureSaved(): Promise<number> {
    return Promise.resolve(0)
  }

  closureRemoved(): Promise<void> {
    return Promise.resolve()
  }
}
