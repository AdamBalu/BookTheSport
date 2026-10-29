import { Injectable } from '@nestjs/common'

import { ActorContextStore } from '../auth/authorization/actor-context.store'
import { CentreContextStore, ResolvedCentre } from '../tenancy/centre-context.store'

/** The resolved centre and the acting centre admin of a `/site` admin route (`Access.staff`, centre required). */
@Injectable()
export class SiteScope {
  constructor(
    private readonly centres: CentreContextStore,
    private readonly actors: ActorContextStore,
  ) {}

  centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A /site route needs a resolved centre (CentreScope required).')
    return centre
  }

  /** The acting staff member's UserAccount id: the `updatedBy` of every write (NFR-11). */
  updatedBy(): string {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A /site admin route needs a staff actor (Access.staff).')
    return staff.userAccountId
  }
}
