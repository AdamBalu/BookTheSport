import { Injectable } from '@nestjs/common'

import { Currency } from '../../generated/prisma'
import { LocalDate, todayIn } from '../catalogue/availability/local-time'
import { CentreContextStore, ResolvedCentre } from '../tenancy/centre-context.store'
import { ConfigScope } from '../tenancy/config-scope'

/**
 * The resolved centre, its currency and local today, the acting staff member and the configuration write lock of a
 * `/pricing` route (pricing design §2.5, ADR-0044 draft): the centre id, the actor and the lock are `ConfigScope`'s,
 * shared with the catalogue. Every pricing write calls `lock()` before any read that decides what it writes.
 */
@Injectable()
export class PricingScope {
  constructor(
    private readonly config: ConfigScope,
    private readonly centres: CentreContextStore,
  ) {}

  centreId(): string {
    return this.config.centreId()
  }

  /** The acting staff member's UserAccount id: the `updatedBy` of every write (NFR-11). */
  updatedBy(): string {
    return this.config.updatedBy()
  }

  /** The centre's currency: amounts are its minor units and a list's VAT rate is one of its rates (NFR-9). */
  currency(): Currency {
    return this.centre().currency
  }

  /** Today at the centre: nothing published changes before it (ADR-0041 draft). */
  today(): LocalDate {
    return todayIn(this.timezone())
  }

  /** The centre's IANA zone: local dates and minutes of a price list are its wall clock. */
  timezone(): string {
    return this.centre().timezone
  }

  lock(): Promise<void> {
    return this.config.lock()
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A pricing route needs a resolved centre (CentreScope required).')
    return centre
  }
}
