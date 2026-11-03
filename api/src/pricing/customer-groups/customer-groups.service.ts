import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import {
  CustomerGroup,
  GroupJoinRule,
  GroupMembershipSource,
  GroupValidityKind,
  Language,
  Prisma,
} from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { fromLocalDate, LocalDate, toLocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { exclusionViolation } from '../../common/exceptions/exclusion-violation'
import { uniqueViolationFields } from '../../common/exceptions/unique-violation'
import { CustomLogger } from '../../logging/logger.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { requireModule } from '../../tenancy/require-module'
import { PricingScope } from '../pricing-scope'
import {
  CreateCustomerGroupDto,
  CustomerGroupDto,
  CustomerGroupQueryDto,
  GroupValidityImpactDto,
  GroupValidityQueryDto,
  MMDD_MAX,
  MMDD_MIN,
  MONTHS_MAX,
  MONTHS_MIN,
  UpdateCustomerGroupDto,
} from './customer-groups.dto'
import { CustomerGroupExtra, CustomerGroupSettings, CustomerGroupsMapper } from './customer-groups.mapper'
import { defaultGroupRow } from './default-group'
import { defaultValidUntil, GroupValidityRule } from './group-validity'

/** Pricing design §2.1: non-archived groups per centre (each is a price-list column). */
const GROUPS_MAX = 20
const MEMBERSHIP_OVERLAP = 'pricing_group_membership_no_overlap'
/**
 * The default group's name when its usual one ("Všichni" / "Everyone") is held by another non-archived group, which
 * only the deploy-window safety net can meet; a further clash appends a number.
 */
const DEFAULT_GROUP_FALLBACK_NAMES: Readonly<Record<Language, string>> = {
  [Language.cs]: 'Všichni (výchozí)',
  [Language.en]: 'Everyone (default)',
}
/** Any leap year: 29 February is a valid yearly day (it reads as 28 February in other years). */
const LEAP_YEAR = 2024

/** The audited columns (ADR-0028): the name, the position, the join rule and the validity rule. */
const AUDITED_FIELDS = [
  'name',
  'sortOrder',
  'joinRule',
  'validityKind',
  'validUntilDate',
  'validUntilMmdd',
  'validityMonths',
] as const satisfies readonly (keyof CustomerGroup)[]

type AuditedGroup = Pick<CustomerGroup, (typeof AUDITED_FIELDS)[number]>

/** Dates as the centre-local day they name, not as a UTC midnight instant. */
const auditValue = (value: unknown): unknown => (value instanceof Date ? toLocalDate(value) : value)

const pick = (values: AuditedGroup): Record<string, unknown> =>
  Object.fromEntries(AUDITED_FIELDS.map((field) => [field, auditValue(values[field])]))

/** The audited fields whose value differs: `[old, new]` records, both empty for a no-op. */
function changedFields(before: AuditedGroup, after: AuditedGroup): [Record<string, unknown>, Record<string, unknown>] {
  const [oldValues, newValues] = [pick(before), pick(after)]
  const changed = AUDITED_FIELDS.filter((field) => oldValues[field] !== newValues[field])
  return [
    Object.fromEntries(changed.map((field) => [field, oldValues[field]])),
    Object.fromEntries(changed.map((field) => [field, newValues[field]])),
  ]
}

const VALIDITY_FIELDS = ['validityKind', 'validUntilDate', 'validUntilMmdd', 'validityMonths'] as const

const ORDER_BY: Prisma.CustomerGroupOrderByWithRelationInput[] = [{ sortOrder: 'asc' }, { id: 'asc' }]

/** A membership valid on centre-local `day` and not revoked at `now` (pricing design §2.2). */
const validOn = (day: LocalDate, now: Date): Prisma.CustomerGroupMembershipWhereInput => ({
  validFrom: { lte: fromLocalDate(day) },
  AND: [
    { OR: [{ validUntil: null }, { validUntil: { gte: fromLocalDate(day) } }] },
    { OR: [{ revokedAt: null }, { revokedAt: { gt: now } }] },
  ],
})

const nameTaken = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.GROUP_NAME_TAKEN,
    'Another customer group of this centre already has this name.',
  )

const defaultLocked = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.DEFAULT_GROUP_LOCKED,
    'The default customer group cannot be changed or archived.',
  )

const groupArchived = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CUSTOMER_GROUP_ARCHIVED, 'The customer group is archived.')

const invalidValidity = (message: string, status = HttpStatus.BAD_REQUEST) =>
  new AppException(status, ErrorCodeEnum.INVALID_GROUP_VALIDITY, message)

const isCalendarMmdd = (mmdd: number): boolean => {
  const [month, day] = [Math.floor(mmdd / 100), mmdd % 100]
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(LEAP_YEAR, month, 0)).getUTCDate()
}

/**
 * Pricing design §2.1 / §4 (400 INVALID_GROUP_VALIDITY): exactly the kind's parameter; `document` only for
 * `desk_verified`; `permanent` only for `membership`, whose product sets the dates (passes G-V12); `untilDate` today or later (`today` null: not checked, for a rule the request leaves unchanged);
 * `untilMmdd` a calendar day; `months` 1–60.
 */
function assertValidRule(rule: GroupValidityRule, joinRule: GroupJoinRule, today: LocalDate | null): void {
  const params = {
    untilDate: rule.kind === GroupValidityKind.until_date,
    untilMmdd: rule.kind === GroupValidityKind.yearly,
    months: rule.kind === GroupValidityKind.months,
  }
  const exact = Object.entries(params).every(
    ([param, wanted]) => (rule[param as keyof typeof params] !== null) === wanted,
  )
  if (!exact) throw invalidValidity('The validity rule must state exactly the parameter of its kind.')
  if (rule.kind === GroupValidityKind.document && joinRule !== GroupJoinRule.desk_verified) {
    throw invalidValidity('Only a group verified at the desk can follow the document’s expiry.')
  }
  if (joinRule === GroupJoinRule.membership && rule.kind !== GroupValidityKind.permanent) {
    throw invalidValidity('The membership sets how long its group lasts, so the group states no validity of its own.')
  }
  if (today !== null && rule.untilDate !== null && rule.untilDate < today) {
    throw invalidValidity('The validity end date must be today or later.')
  }
  if (
    rule.untilMmdd !== null &&
    !(rule.untilMmdd >= MMDD_MIN && rule.untilMmdd <= MMDD_MAX && isCalendarMmdd(rule.untilMmdd))
  ) {
    throw invalidValidity('The yearly validity end must be a day of the year (MMDD).')
  }
  if (rule.months !== null && !(rule.months >= MONTHS_MIN && rule.months <= MONTHS_MAX)) {
    throw invalidValidity('The validity must last between 1 and 60 months.')
  }
}

/** A membership the recompute would change: its id, its current and its recomputed `validUntil`. */
interface Recomputed {
  id: number
  customerProfileId: string
  validFrom: LocalDate
  validUntil: LocalDate | null
  recomputed: LocalDate | null
  /** A non-null `revokedAt` (in the future: still valid today) keeps the row out of the overlap exclusion. */
  revoked: boolean
}

/** Two inclusive date windows overlap (`daterange(…, '[]') &&`); null = open-ended. */
const overlaps = (aFrom: LocalDate, aUntil: LocalDate | null, bFrom: LocalDate, bUntil: LocalDate | null): boolean =>
  (bUntil === null || aFrom <= bUntil) && (aUntil === null || bFrom <= aUntil)

/** Ends earlier: a permanent membership gets an end, or a dated one an earlier end. */
const endsEarlier = ({ validUntil, recomputed }: Recomputed): boolean =>
  recomputed !== null && (validUntil === null || recomputed < validUntil)

/**
 * PRC-3 / XC-26: the centre's customer groups (pricing design §2.1, §4, §5). Runs in the request transaction; every
 * write takes the configuration lock before the reads that decide it.
 */
@Injectable()
export class CustomerGroupsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: PricingScope,
    private readonly audit: AuditService,
    private readonly mapper: CustomerGroupsMapper,
    private readonly logger: CustomLogger,
    private readonly centres: CentreContextStore,
  ) {}

  /** The default group first (sort order 0, it is created first); the page and the count are one snapshot. */
  async getAll(query: CustomerGroupQueryDto): Promise<{ data: CustomerGroupDto[]; total: number }> {
    await this.ensureDefaultGroup()
    const where: Prisma.CustomerGroupWhereInput = query.includeArchived === true ? {} : { archivedAt: null }
    const groups = await this.txHost.tx.customerGroup.findMany({
      where,
      orderBy: ORDER_BY,
      take: query.pageSize,
      skip: query.pageNumber * query.pageSize,
    })
    const total = await this.txHost.tx.customerGroup.count({ where })
    return { data: this.mapper.mapArrayCustomerGroupToDto(groups, await this.extrasOf(groups)), total }
  }

  /** Archived ones too. Another centre's or an unknown id → 404 (XC-3). */
  async get(groupId: string): Promise<CustomerGroupDto> {
    const group = await this.findGroup(groupId)
    const extras = await this.extrasOf([group])
    return this.mapper.mapCustomerGroupToDto(group, extras.get(group.id) ?? { memberCount: 0 })
  }

  /** Appended last; at most 20 non-archived groups. */
  async create(dto: CreateCustomerGroupDto): Promise<CustomerGroupDto> {
    await this.scope.lock()
    await this.ensureDefaultGroup()
    const rule = this.mapper.ruleOfDto(dto.validity)
    this.assertDocumentsOn(rule.kind)
    assertValidRule(rule, this.mapper.joinRuleOfDto(dto.joinRule), this.scope.today())
    await this.assertBelowLimit()
    const max = await this.txHost.tx.customerGroup.aggregate({ _max: { sortOrder: true } })
    const data = this.mapper.createCustomerGroupFromDto(dto, {
      centreId: this.scope.centreId(),
      sortOrder: (max._max.sortOrder ?? -1) + 1,
      updatedBy: this.scope.updatedBy(),
    })
    const group = await this.withNameRule(() => this.txHost.tx.customerGroup.create({ data }))
    await this.audit.record(this.txHost.tx, {
      entityType: 'CustomerGroup',
      entityId: group.id,
      oldValues: null,
      newValues: pick(group),
    })
    return this.get(group.id)
  }

  /**
   * Name and validity rule, merged and saved; audited with the changed fields (none changed and nothing recomputed: a
   * no-op without an entry). `applyToExisting` recomputes the existing members' `validUntil` from the new rule (§5).
   */
  async update(groupId: string, dto: UpdateCustomerGroupDto): Promise<CustomerGroupDto> {
    await this.scope.lock()
    const group = await this.findEditableGroup(groupId)
    const settings = this.mapper.patchCustomerGroupFromDto(dto, group)
    if (dto.validity !== undefined) {
      this.assertDocumentsOn(this.mapper.ruleOfDto(dto.validity).kind)
      // An unchanged rule whose end date has passed does not block a rename; a new rule or a recompute is checked.
      const [, changed] = changedFields(group, { ...group, ...settings })
      const ruleChanged = VALIDITY_FIELDS.some((field) => field in changed)
      const today = ruleChanged || dto.applyToExisting === true ? this.scope.today() : null
      assertValidRule(this.mapper.ruleOfDto(dto.validity), group.joinRule, today)
    }
    if (dto.applyToExisting === true && settings.validityKind === GroupValidityKind.document) {
      throw invalidValidity('The document’s expiry cannot be recomputed for existing members.', HttpStatus.CONFLICT)
    }
    const [oldValues, newValues] = changedFields(group, { ...group, ...settings })
    if (Object.keys(newValues).length > 0) await this.save(group.id, settings)
    const recomputedMembers = dto.applyToExisting === true ? await this.recompute(group.id, settings) : 0
    const recompute = dto.applyToExisting === true ? { appliedToExisting: true, recomputedMembers } : {}
    if (Object.keys(newValues).length > 0 || recomputedMembers > 0) {
      await this.audit.record(this.txHost.tx, {
        entityType: 'CustomerGroup',
        entityId: group.id,
        oldValues,
        newValues: { ...newValues, ...recompute },
      })
    }
    return this.get(group.id)
  }

  /** A document's expiry is Studentský status (centre modules design §7.3). Existing groups and rows stay as they are. */
  private assertDocumentsOn(kind: GroupValidityKind): void {
    if (kind === GroupValidityKind.document) requireModule(this.centres.modules(), CentreModuleEnum.STUDENT_STATUS)
  }

  /**
   * `/impact`, read-only: what `applyToExisting` would do with `query`'s rule today, over the same memberships the
   * recompute selects (pricing design §4).
   */
  async impact(groupId: string, query: GroupValidityQueryDto): Promise<GroupValidityImpactDto> {
    const group = await this.findEditableGroup(groupId)
    const rule = this.mapper.ruleOfDto(query)
    const today = this.scope.today()
    assertValidRule(rule, group.joinRule, today)
    const members = await this.recomputeSelection(group.id, rule)
    if (rule.kind === GroupValidityKind.document) {
      return {
        memberCount: members.length,
        endEarlierCount: 0,
        endedCount: 0,
        conflictCount: 0,
        uniformValidUntil: null,
        recomputable: false,
      }
    }
    const distinct = new Set(members.map(({ recomputed }) => recomputed))
    const [uniform] = distinct.size === 1 ? [...distinct] : [null]
    return {
      memberCount: members.length,
      endEarlierCount: members.filter(endsEarlier).length,
      endedCount: members.filter(({ recomputed }) => recomputed !== null && recomputed < today).length,
      conflictCount: (await this.conflictsOf(group.id, members)).length,
      uniformValidUntil:
        rule.kind === GroupValidityKind.until_date || rule.kind === GroupValidityKind.yearly ? (uniform ?? null) : null,
      recomputable: true,
    }
  }

  /** Idempotent. Existing memberships run their course; the group gets no new members or price-list column. */
  archive(groupId: string): Promise<CustomerGroupDto> {
    return this.setArchived(groupId, true)
  }

  /** Idempotent; 409 GROUP_NAME_TAKEN when a non-archived group took the name meanwhile, and the limit applies. */
  restore(groupId: string): Promise<CustomerGroupDto> {
    return this.setArchived(groupId, false)
  }

  /**
   * The safety net of a centre without its default group (created by a release older than the pricing migration in
   * the deploy window): created through `defaultGroupRow` under the configuration lock, before the list reads and
   * before a create or restore appends, so it takes sort order 0 ahead of the groups added after it. Its usual name
   * held by another non-archived group (case-insensitive, as the partial unique compares) → the fallback name.
   */
  private async ensureDefaultGroup(): Promise<void> {
    const where: Prisma.CustomerGroupWhereInput = { joinRule: GroupJoinRule.automatic }
    if ((await this.txHost.tx.customerGroup.count({ where })) > 0) return
    await this.scope.lock()
    if ((await this.txHost.tx.customerGroup.count({ where })) > 0) return
    const centreId = this.scope.centreId()
    const { defaultLanguage } = await this.txHost.tx.centre.findUniqueOrThrow({
      where: { id: centreId },
      select: { defaultLanguage: true },
    })
    const row = defaultGroupRow(centreId, defaultLanguage)
    const name = await this.freeName(row.name, DEFAULT_GROUP_FALLBACK_NAMES[defaultLanguage])
    await this.txHost.tx.customerGroup.create({ data: { ...row, name, updatedBy: this.scope.updatedBy() } })
    this.logger.warn({
      message: 'Default customer group was missing and has been created',
      code: 'DEFAULT_GROUP_CREATED',
      centreId,
    })
  }

  /** `name` unless a non-archived group holds it (case-insensitive), else `fallback`, else `fallback` with a number. */
  private async freeName(name: string, fallback: string): Promise<string> {
    const taken = async (candidate: string) =>
      (await this.txHost.tx.customerGroup.count({
        where: { archivedAt: null, name: { equals: candidate, mode: 'insensitive' } },
      })) > 0
    if (!(await taken(name))) return name
    let candidate = fallback
    for (let n = 2; await taken(candidate); n++) candidate = `${fallback} ${String(n)}`
    return candidate
  }

  private async setArchived(groupId: string, archived: boolean): Promise<CustomerGroupDto> {
    await this.scope.lock()
    if (!archived) await this.ensureDefaultGroup()
    const group = await this.findGroup(groupId)
    if (group.joinRule === GroupJoinRule.automatic) {
      if (archived) throw defaultLocked()
      return this.get(group.id)
    }
    if ((group.archivedAt !== null) === archived) return this.get(group.id)
    if (!archived) await this.assertBelowLimit()
    const archivedAt = archived ? new Date() : null
    await this.withNameRule(() =>
      this.txHost.tx.customerGroup.update({
        where: this.whereId(group.id),
        data: { archivedAt, updatedBy: this.scope.updatedBy() },
      }),
    )
    await this.audit.record(this.txHost.tx, {
      entityType: 'CustomerGroup',
      entityId: group.id,
      oldValues: { archivedAt: group.archivedAt },
      newValues: { archivedAt },
    })
    return this.get(group.id)
  }

  private async save(groupId: string, settings: CustomerGroupSettings): Promise<void> {
    await this.withNameRule(() =>
      this.txHost.tx.customerGroup.update({
        where: this.whereId(groupId),
        data: { ...settings, updatedBy: this.scope.updatedBy() },
      }),
    )
  }

  /**
   * XC-26, under the caller's lock: each selected membership whose recomputed `validUntil` differs gets it (one write
   * per distinct value) with the actor as `updatedBy`. Returns how many changed. A recomputed end overlapping a later
   * membership of the same profile → 409 GROUP_MEMBERSHIP_OVERLAP.
   */
  private async recompute(groupId: string, settings: CustomerGroupSettings): Promise<number> {
    const members = await this.recomputeSelection(groupId, this.mapper.ruleOfGroup(settings))
    const changed = members.filter(({ validUntil, recomputed }) => validUntil !== recomputed)
    const byValue = new Map<LocalDate | null, number[]>()
    for (const { id, recomputed } of changed) byValue.set(recomputed, [...(byValue.get(recomputed) ?? []), id])
    try {
      for (const [validUntil, ids] of byValue) {
        await this.txHost.tx.customerGroupMembership.updateMany({
          where: { id: { in: ids } },
          data: {
            validUntil: validUntil === null ? null : fromLocalDate(validUntil),
            updatedBy: this.scope.updatedBy(),
          },
        })
      }
    } catch (err: unknown) {
      if (exclusionViolation(err) === MEMBERSHIP_OVERLAP) {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCodeEnum.GROUP_MEMBERSHIP_OVERLAP,
          'A recomputed membership would overlap another membership of the same customer in this group.',
        )
      }
      throw err
    }
    return changed.length
  }

  /**
   * The memberships of the group valid today that no membership manages, sold or imported (pricing design §5), each with its recomputed
   * `validUntil` = `defaultValidUntil(rule, validFrom)`; for `document` the current one (it cannot be recomputed).
   */
  private async recomputeSelection(groupId: string, rule: GroupValidityRule): Promise<Recomputed[]> {
    const memberships = await this.txHost.tx.customerGroupMembership.findMany({
      where: {
        groupId,
        source: { not: GroupMembershipSource.membership },
        membershipId: null,
        ...validOn(this.scope.today(), new Date()),
      },
      select: { id: true, customerProfileId: true, validFrom: true, validUntil: true, revokedAt: true },
      orderBy: { id: 'asc' },
    })
    return memberships.map(({ id, customerProfileId, validFrom, validUntil, revokedAt }) => {
      const current = validUntil === null ? null : toLocalDate(validUntil)
      const from = toLocalDate(validFrom)
      const recomputed = rule.kind === GroupValidityKind.document ? current : defaultValidUntil(rule, from)
      return { id, customerProfileId, validFrom: from, validUntil: current, recomputed, revoked: revokedAt !== null }
    })
  }

  /**
   * The selected memberships whose recomputed window would overlap another non-revoked membership of the same
   * customer in the group (the recompute would answer 409 GROUP_MEMBERSHIP_OVERLAP); one query for the others.
   */
  private async conflictsOf(groupId: string, members: Recomputed[]): Promise<Recomputed[]> {
    const changed = members.filter((member) => !member.revoked && member.recomputed !== member.validUntil)
    if (changed.length === 0) return []
    const others = await this.txHost.tx.customerGroupMembership.findMany({
      where: {
        groupId,
        customerProfileId: { in: changed.map((member) => member.customerProfileId) },
        revokedAt: null,
        id: { notIn: changed.map((member) => member.id) },
      },
      select: { customerProfileId: true, validFrom: true, validUntil: true },
    })
    return changed.filter((member) =>
      others.some(
        (other) =>
          other.customerProfileId === member.customerProfileId &&
          overlaps(
            member.validFrom,
            member.recomputed,
            toLocalDate(other.validFrom),
            other.validUntil === null ? null : toLocalDate(other.validUntil),
          ),
      ),
    )
  }

  private findGroup(groupId: string): Promise<CustomerGroup> {
    return this.txHost.tx.customerGroup.findUniqueOrThrow({ where: this.whereId(groupId) })
  }

  /** A group whose rule an admin may change: not the default (409 DEFAULT_GROUP_LOCKED), not archived (409). */
  private async findEditableGroup(groupId: string): Promise<CustomerGroup> {
    const group = await this.findGroup(groupId)
    if (group.joinRule === GroupJoinRule.automatic) throw defaultLocked()
    if (group.archivedAt !== null) throw groupArchived()
    return group
  }

  private whereId(groupId: string): Prisma.CustomerGroupWhereUniqueInput {
    return { centreId_id: { centreId: this.scope.centreId(), id: groupId } }
  }

  private async assertBelowLimit(): Promise<void> {
    const active = await this.txHost.tx.customerGroup.count({ where: { archivedAt: null } })
    if (active >= GROUPS_MAX) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.PRICING_LIMIT_REACHED,
        'The centre already has the maximum number of customer groups.',
      )
    }
  }

  /**
   * P2002 of a group write can only be the `lower(name)` partial unique (the default group is never written here, the
   * other unique is `(centre_id, id)`): mapped by model, never by the column list (the adapters report it differently).
   */
  private async withNameRule<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write()
    } catch (err: unknown) {
      if (uniqueViolationFields(err) !== null) throw nameTaken()
      throw err
    }
  }

  /**
   * `memberCount` of each group in one grouped query: memberships valid today; for the default group, the centre's
   * customer profiles (everyone is in it).
   */
  private async extrasOf(groups: CustomerGroup[]): Promise<Map<string, CustomerGroupExtra>> {
    const counts = await this.txHost.tx.customerGroupMembership.groupBy({
      by: ['groupId'],
      where: { groupId: { in: groups.map((group) => group.id) }, ...validOn(this.scope.today(), new Date()) },
      _count: { _all: true },
    })
    const extras = new Map(counts.map(({ groupId, _count }) => [groupId, { memberCount: _count._all }]))
    const defaultGroup = groups.find((group) => group.joinRule === GroupJoinRule.automatic)
    if (defaultGroup) {
      const profiles = await this.txHost.tx.customerProfile.count({ where: { deletedAt: null } })
      extras.set(defaultGroup.id, { memberCount: profiles })
    }
    return extras
  }
}
