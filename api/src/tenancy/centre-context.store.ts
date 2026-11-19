import { Injectable } from '@nestjs/common'
import { ClsService, ClsStore } from 'nestjs-cls'

import { CentreKind, CentreStatus, Currency } from '../../generated/prisma'
import { CentreModuleSet } from './centre-modules'

/** The centre a request was resolved to (XC-4). Platform data only: no personal data, safe to log. */
export interface ResolvedCentre {
  id: string
  slug: string
  timezone: string
  currency: Currency
  /**
   * A `suspended` centre answers 503 CENTRE_SUSPENDED outside `@AvailableWhenSuspended()` routes (PLT-2). A `prelive`
   * one answers the same, except to its own staff and a platform admin with a live grant (data migration plan P18).
   */
  status: CentreStatus
  /** `trial` for a self-service trial (PLT-5, trial design §3.2): anonymous, confined, deleted after its expiry. */
  kind: CentreKind
  /** Set exactly for a trial (CHECK `centre_trial_expiry`): from then on it answers as suspended. */
  trialExpiresAt: Date | null
  /**
   * The centre's public web host as this request resolved it, built from validated parts only: `<slug>.<matched base
   * domain>` or the centre's own custom domain (never the raw Host / X-Forwarded-Host, no port). In the dev/test path
   * prefix mode it is `<slug>.<first CENTRE_BASE_DOMAINS entry>`.
   */
  webHost: string
  /** What this centre has (centre modules design §3), cached with the centre: other replicas follow within 60 s. */
  modules: CentreModuleSet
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

  /** What this request's centre has, for a service gate. A job has no request, and reads the flags from its own row. */
  modules(): CentreModuleSet {
    const centre = this.get()
    if (!centre) throw new Error('A module gate needs a resolved centre (CentreScope required).')
    return centre.modules
  }

  set(centre: ResolvedCentre): void {
    this.cls.set('centre', centre)
  }
}
