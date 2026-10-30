import { Injectable } from '@nestjs/common'

import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { LocalDate, todayIn } from '../availability/local-time'

/** The resolved centre, its local today and the acting staff member of an opening-hours or closure route. */
@Injectable()
export class HoursScope {
  constructor(
    private readonly centres: CentreContextStore,
    private readonly actors: ActorContextStore,
  ) {}

  centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('An opening-hours route needs a resolved centre (CentreScope required).')
    return centre
  }

  /** The centre's time zone: every local date, minute and instant of these routes is read in it (ADR-0037 draft). */
  timezone(): string {
    return this.centre().timezone
  }

  /** Today at the centre: the line between past (immutable) and upcoming configuration (ADR-0036 draft). */
  today(): LocalDate {
    return todayIn(this.timezone())
  }

  /** The acting staff member's UserAccount id: the `updatedBy` of every write (NFR-11). */
  updatedBy(): string {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('An opening-hours route needs a staff actor (Access.staff).')
    return staff.userAccountId
  }
}
