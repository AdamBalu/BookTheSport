import { Inject, Injectable, StreamableFile } from '@nestjs/common'

import { ConsentKind, GroupJoinRule, PersonRelation } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { PersonalDataAccessService } from '../../audit/personal-data-access.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { assertMayExport } from '../../auth/authorization/staff-permissions'
import { fromLocalDate, todayIn } from '../../catalogue/availability/local-time'
import { csvFile } from '../../common/csv/csv-cell'
import { LIVE_PROFILE } from '../../customer/live-profile'
import { SETTLEMENT, Settlement } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { TenantTx } from '../personal-data.port'
import { CustomerCsvMapper } from './customer-csv.mapper'

const CSV_TYPE = 'text/csv; charset=utf-8'
/**
 * The file and its log stay one transaction (§13.14), so the job can't be split, and at 50 000 profiles the access rows
 * alone outrun the default 10 s (measured, `test/pg/customer-list-export-performance`). Design §4.3 allows 30 s.
 */
const EXPORT_TX = { timeout: 30_000 }

/** The list's order: folded last name, first name, then id. The sort key lives in code, on the one read of the rows. */
const byFoldedName = <T extends { id: string; people: { searchLast: string; searchFirst: string }[] }>(
  rows: readonly T[],
): T[] => {
  const keyOf = (row: T) => `${row.people.at(0)?.searchLast ?? ''} ${row.people.at(0)?.searchFirst ?? ''} ${row.id}`
  return rows
    .map((row) => ({ key: keyOf(row), row }))
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map(({ row }) => row)
}

/**
 * XC-16 (customer-data-gdpr design §2.5): every live customer of the centre, or one group's members valid today, as a CSV.
 * In one transaction: one `export` access row per profile and one `CustomerExport` audit entry, or no file at
 * all, so no export ever leaves without its log (§13.14).
 */
@Injectable()
export class CustomerListExportService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly dataAccess: PersonalDataAccessService,
    private readonly audit: AuditService,
    private readonly mapper: CustomerCsvMapper,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
  ) {}

  async export(requestedGroupId: string | undefined): Promise<StreamableFile> {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('The list export needs a staff actor (Access.staff).')
    assertMayExport(staff)
    const centre = this.centre()
    return this.tenantDb.run(centre.id, (tx) => this.build(tx, centre, requestedGroupId), EXPORT_TX)
  }

  private async build(
    tx: TenantTx,
    centre: ResolvedCentre,
    requestedGroupId: string | undefined,
  ): Promise<StreamableFile> {
    const today = fromLocalDate(todayIn(centre.timezone))
    const validToday = {
      revokedAt: null,
      validFrom: { lte: today },
      OR: [{ validUntil: null }, { validUntil: { gte: today } }],
      group: { archivedAt: null },
    }
    const groupId = requestedGroupId === undefined ? null : await this.groupFilter(tx, requestedGroupId)
    const rows = await tx.customerProfile.findMany({
      where: {
        ...LIVE_PROFILE,
        deletedAt: null,
        ...(groupId === null ? {} : { groupMemberships: { some: { ...validToday, groupId } } }),
      },
      select: {
        id: true,
        customerNumber: true,
        emailNormalized: true,
        phoneE164: true,
        language: true,
        createdAt: true,
        people: {
          where: { relation: PersonRelation.self },
          select: { firstName: true, lastName: true, searchLast: true, searchFirst: true },
          take: 1,
        },
      },
    })
    const profiles = byFoldedName(rows)

    const memberships = await tx.customerGroupMembership.findMany({
      where: validToday,
      select: { customerProfileId: true, group: { select: { name: true } } },
      orderBy: [{ group: { sortOrder: 'asc' } }, { groupId: 'asc' }],
    })
    const groups = new Map<string, string[]>()
    for (const { customerProfileId, group } of memberships)
      groups.set(customerProfileId, [...(groups.get(customerProfileId) ?? []), group.name])
    // DISTINCT ON (customer_profile_id): the latest record of each profile, which is the consent as it stands now.
    const consents = await tx.consentRecord.findMany({
      where: { kind: ConsentKind.marketing },
      distinct: ['customerProfileId'],
      orderBy: [{ customerProfileId: 'asc' }, { givenAt: 'desc' }, { id: 'desc' }],
      select: { customerProfileId: true, granted: true },
    })
    const { defaultLanguage } = await tx.centre.findUniqueOrThrow({
      where: { id: centre.id },
      select: { defaultLanguage: true },
    })

    const ids = profiles.map((profile) => profile.id)
    await this.dataAccess.recordExport(tx, ids, 'staff')
    await this.audit.record(tx, {
      entityType: 'CustomerExport',
      entityId: centre.id,
      oldValues: null,
      newValues: { format: 'csv', groupId: requestedGroupId ?? null, rowCount: ids.length },
    })
    const cells = this.mapper.toRows(profiles, {
      groups,
      marketing: new Map(consents.map((consent) => [consent.customerProfileId, consent.granted])),
      credit: await this.settlement.creditBalancesOf(tx, ids),
      timezone: centre.timezone,
      language: defaultLanguage,
    })
    return new StreamableFile(Buffer.from(csvFile(cells), 'utf8'), {
      type: CSV_TYPE,
      disposition: `attachment; filename="bookthesport-customers-${centre.slug}.csv"`,
    })
  }

  /** The group to filter by: 404 for an unknown or another centre's group (RLS); the default group filters nothing. */
  private async groupFilter(tx: TenantTx, groupId: string): Promise<string | null> {
    const group = await tx.customerGroup.findUniqueOrThrow({
      where: { id: groupId },
      select: { joinRule: true },
    })
    return group.joinRule === GroupJoinRule.automatic ? null : groupId
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('The list export ran without a resolved centre.')
    return centre
  }
}
