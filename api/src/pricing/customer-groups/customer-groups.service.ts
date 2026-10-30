import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import {
  CustomerGroup,
  GroupJoinRule,
  GroupMembershipSource,
  GroupValidityKind,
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
 * `desk_verified`; `untilDate` today or later; `untilMmdd` a calendar day; `months` 1–60.
 */
function assertValidRule(rule: GroupValidityRule, joinRule: GroupJoinRule, today: LocalDate): void {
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
  if (rule.untilDate !== null && rule.untilDate < today) {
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
  validUntil: LocalDate | null
  recomputed: LocalDate | null
}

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
    const rule = this.mapper.ruleOfDto(dto.validity)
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
    if (dto.validity !== undefined) {
      assertValidRule(this.mapper.ruleOfDto(dto.validity), group.joinRule, this.scope.today())
    }
    const settings = this.mapper.patchCustomerGroupFromDto(dto, group)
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
   * the deploy window): created through `defaultGroupRow` under the configuration lock, so the list always has it.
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
    await this.txHost.tx.customerGroup.create({
      data: { ...defaultGroupRow(centreId, defaultLanguage), updatedBy: this.scope.updatedBy() },
    })
    this.logger.warn({
      message: 'Default customer group was missing and has been created',
      code: 'DEFAULT_GROUP_CREATED',
    })
  }

  private async setArchived(groupId: string, archived: boolean): Promise<CustomerGroupDto> {
    await this.scope.lock()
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
   * The memberships of the group valid today that no pass grants (pricing design §5), each with its recomputed
   * `validUntil` = `defaultValidUntil(rule, validFrom)`; for `document` the current one (it cannot be recomputed).
   */
  private async recomputeSelection(groupId: string, rule: GroupValidityRule): Promise<Recomputed[]> {
    const memberships = await this.txHost.tx.customerGroupMembership.findMany({
      where: {
        groupId,
        source: { not: GroupMembershipSource.membership },
        ...validOn(this.scope.today(), new Date()),
      },
      select: { id: true, validFrom: true, validUntil: true },
      orderBy: { id: 'asc' },
    })
    return memberships.map(({ id, validFrom, validUntil }) => {
      const current = validUntil === null ? null : toLocalDate(validUntil)
      const recomputed =
        rule.kind === GroupValidityKind.document ? current : defaultValidUntil(rule, toLocalDate(validFrom))
      return { id, validUntil: current, recomputed }
    })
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
