import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { AuditService } from '../../audit/audit.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { ConfigScope } from '../../tenancy/config-scope'
import { countInactiveProfiles, inactivityCutoff } from './inactivity'
import { RetentionDto, RetentionImpactDto, RetentionImpactQuery, SaveRetentionDto } from './retention.dto'
import { RetentionMapper } from './retention.mapper'

/** GDPR-2 (design §2.6, §5.4): the centre's inactivity period and how many customers it reaches, in the request transaction. */
@Injectable()
export class RetentionService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: ConfigScope,
    private readonly centres: CentreContextStore,
    private readonly audit: AuditService,
    private readonly mapper: RetentionMapper,
  ) {}

  async get(): Promise<RetentionDto> {
    return this.toDto(await this.readSettings())
  }

  async impact(query: RetentionImpactQuery): Promise<RetentionImpactDto> {
    return { months: query.months, affected: await this.countAt(query.months) }
  }

  /** An unchanged value writes nothing, so an autosave of the same value leaves no audit entry. */
  async save(body: SaveRetentionDto): Promise<RetentionDto> {
    await this.scope.lock()
    const settings = await this.readSettings()
    const { anonymiseAfterMonths } = body
    if (settings.anonymiseAfterMonths === anonymiseAfterMonths) return this.toDto(settings)
    await this.txHost.tx.centreSettings.update({
      where: { id: settings.id },
      data: { anonymiseAfterMonths, updatedBy: this.scope.updatedBy() },
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'CentreSettings',
      entityId: settings.id,
      oldValues: { anonymiseAfterMonths: settings.anonymiseAfterMonths },
      newValues: { anonymiseAfterMonths },
    })
    return this.toDto({ anonymiseAfterMonths })
  }

  private readSettings() {
    return this.txHost.tx.centreSettings.findUniqueOrThrow({
      where: { centreId: this.scope.centreId() },
      select: { id: true, anonymiseAfterMonths: true },
    })
  }

  private async toDto(settings: { anonymiseAfterMonths: number }): Promise<RetentionDto> {
    return this.mapper.mapRetentionToDto(settings, {
      nextRunCount: await this.countAt(settings.anonymiseAfterMonths),
    })
  }

  private countAt(months: number): Promise<number> {
    const centre = this.centre()
    return countInactiveProfiles(this.txHost.tx, centre.id, inactivityCutoff(centre.timezone, months, new Date()))
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A retention route needs a resolved centre (CentreScope required).')
    return centre
  }
}
