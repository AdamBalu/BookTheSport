import { Injectable } from '@nestjs/common'
import { ClsService, ClsStore } from 'nestjs-cls'

/** Which paired tablet is calling, as `AccessGuard` established it for this request. */
export interface KioskContext {
  kioskId: string
}

interface KioskClsStore extends ClsStore {
  kiosk?: KioskContext
}

/** The typed CLS key `kiosk`: set by `AccessGuard` on an `Access.kiosk()` route, where `ActorContextStore` stays empty. */
@Injectable()
export class KioskContextStore {
  constructor(private readonly cls: ClsService<KioskClsStore>) {}

  get(): KioskContext | null {
    return (this.cls.isActive() ? this.cls.get('kiosk') : undefined) ?? null
  }

  set(kiosk: KioskContext): void {
    this.cls.set('kiosk', kiosk)
  }
}
