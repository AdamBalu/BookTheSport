import { Injectable } from '@nestjs/common'

import { CentreKind, Prisma } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { defaultBookingRows } from '../../booking/rules/default-booking-rules'
import { defaultGroupRow } from '../../pricing/customer-groups/default-group'
import { defaultNumberSeriesRows, localYearOf } from '../../sales/billing/default-number-series'
import { PlatformTx } from '../db/platform-db.service'
import { TrialAccessPort } from '../trials/trial-access.port'
import { CENTRE_SELECT, PlatformCentre } from './platform-centre.mapper'

/** A self-service trial centre (PLT-5, trial design §1.2): anonymous, deleted after `trialExpiresAt`. */
export interface TrialCentreTerms {
  kind: typeof CentreKind.trial
  trialExpiresAt: Date
}

/**
 * Who creates the centre: the calling platform admin (PLT-1, their `UserAccount` id), or the system itself (the trial
 * provisioning job, which has no person behind it: its rows carry no `updatedBy` and its audit entry actor kind `system`).
 */
export type CentreCreator = { kind: 'platformAdmin'; accountId: string } | { kind: 'system' }

/** The audited columns of a centre (configuration only). */
const auditedCentre = (centre: PlatformCentre): Record<string, unknown> => ({
  name: centre.name,
  slug: centre.slug,
  customDomain: centre.customDomain,
  status: centre.status,
  suspendedAt: centre.suspendedAt,
  currency: centre.currency,
  defaultLanguage: centre.defaultLanguage,
  timezone: centre.timezone,
})

/**
 * Trial design §1.2 step 1: a new centre with everything every centre is born with, in the caller's platform transaction:
 * the centre (and its site, from `data`), its default customer group (pricing design §3), its default booking rules
 * (customer-booking design §3), its default number series (payments design §2.10) and the platform audit entry. The
 * platform console's PLT-1 create and the trial provisioning both make centres here, so a future invariant reaches both.
 */
@Injectable()
export class CentreFactory {
  constructor(
    private readonly audit: AuditService,
    private readonly trials: TrialAccessPort,
  ) {}

  async create(
    tx: PlatformTx,
    data: Prisma.CentreCreateInput,
    creator: CentreCreator,
    trial?: TrialCentreTerms,
  ): Promise<PlatformCentre> {
    const actorId = creator.kind === 'platformAdmin' ? creator.accountId : null
    // Trial design §6 S5: a trial lives on its random `trial-…` host only, never on a domain of the visitor's choosing.
    if (trial && typeof data.customDomain === 'string') this.trials.assertNotTrial(trial)
    const created = await tx.centre.create({ data: { ...data, ...trial }, select: CENTRE_SELECT })
    // Pricing invariant (pricing design §3): every centre has its default group, created with it.
    await tx.customerGroup.create({
      data: { ...defaultGroupRow(created.id, created.defaultLanguage), updatedBy: actorId },
    })
    // Booking invariant (customer-booking design §3): its settings and one current cancellation policy.
    const booking = defaultBookingRows(created.id, actorId)
    await tx.centreSettings.create({ data: booking.settings })
    await tx.cancellationPolicy.create({ data: booking.policy })
    await tx.benefitProvider.create({ data: booking.benefitProvider })
    // Payments invariant (payments design §2.10): the three series a document is numbered from.
    await tx.numberSeries.createMany({
      data: defaultNumberSeriesRows(created.id, localYearOf(new Date(), created.timezone), actorId),
    })
    const change = {
      entityType: 'Centre' as const,
      entityId: created.id,
      oldValues: null,
      newValues: { ...auditedCentre(created), ...trial },
    }
    if (creator.kind === 'platformAdmin') await this.audit.recordPlatform(tx, change, creator.accountId)
    else await this.audit.recordSystem(tx, change)
    return created
  }
}
