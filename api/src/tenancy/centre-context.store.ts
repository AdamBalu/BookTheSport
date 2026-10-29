import { Injectable } from '@nestjs/common'
import { ClsService, ClsStore } from 'nestjs-cls'

import { Currency } from '../../generated/prisma'

/** The centre a request was resolved to (XC-4). Platform data only: no personal data, safe to log. */
export interface ResolvedCentre {
  id: string
  slug: string
  timezone: string
  currency: Currency
}

interface TenancyClsStore extends ClsStore {
  centre?: ResolvedCentre
}

/** The typed CLS key `centre`: set once per request by `CentreGuard`, read by everything after it. */
@Injectable()
export class CentreContextStore {
  constructor(private readonly cls: ClsService<TenancyClsStore>) {}

  get(): ResolvedCentre | undefined {
    return this.cls.isActive() ? this.cls.get('centre') : undefined
  }

  set(centre: ResolvedCentre): void {
    this.cls.set('centre', centre)
  }
}
