import { Injectable } from '@nestjs/common'
import { ClsService, ClsStore } from 'nestjs-cls'

interface PlatformStepClsStore extends ClsStore {
  platformStep?: true
}

/**
 * ADR-0031 draft: marks the duration of one `PlatformDb.run` step, so `TenantDb.run` can refuse to open inside it.
 * Lives in the core because `TenantDb` reads it; only the platform module's `PlatformDb` sets it.
 */
@Injectable()
export class PlatformStepStore {
  constructor(private readonly cls: ClsService<PlatformStepClsStore>) {}

  isActive(): boolean {
    return this.cls.isActive() && this.cls.get('platformStep') === true
  }

  /** Runs `fn` in a child CLS context (a copy of the current one) with the flag set; the caller's context never has it. */
  during<T>(fn: () => Promise<T>): Promise<T> {
    return this.cls.run({ ifNested: 'inherit' }, () => {
      this.cls.set('platformStep', true)
      return fn()
    })
  }
}
