import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { BookingStatus, FeeKind, GroupJoinRule, RefundTarget } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { uniqueViolationFields } from '../../common/exceptions/unique-violation'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { ConfigScope } from '../../tenancy/config-scope'
import { KiosksService } from '../kiosk/kiosks.service'
import { BookingRulesDto, PERCENT_MAX, SaveBookingRulesDto } from './booking-rules.dto'
import { CheckInModeEnum, TopUpRuleModeEnum } from './booking-rules.enum'
import {
  BookingRulesMapper,
  BookingSettingsFields,
  PolicyContent,
  PolicyWithTiers,
  thresholdMinutes,
  TierValues,
  TOP_UP_RULE_MODES,
} from './booking-rules.mapper'

/** The settings columns the rules form edits, each audited by name when it changes (ADR-0028). */
const SETTINGS_FIELDS = [
  'holdMinutes',
  'lateCancelLimitCount',
  'lateCancelPeriodDays',
  'lateCancelDepositMinor',
  'maxCourtsAtOnce',
  'checkInMode',
  'selfCheckInEnabled',
  'reminderLeadHours',
  'topUpRuleMode',
  'topUpRuleMinor',
] as const satisfies readonly (keyof BookingSettingsFields)[]

/** The pay-later flag of the live items, by sort order (archived ones keep theirs for a restore). */
const LIVE_BY_SORT_ORDER = {
  where: { archivedAt: null },
  orderBy: [{ sortOrder: 'asc' as const }, { id: 'asc' as const }],
  select: { id: true, payLaterAllowed: true } as const,
}

/** The court limit override of the live groups, by sort order (archived ones keep theirs for a restore). */
const LIVE_GROUP_LIMITS = {
  where: { archivedAt: null },
  orderBy: [{ sortOrder: 'asc' as const }, { id: 'asc' as const }],
  select: { id: true, maxCourtsAtOnce: true } as const,
}

const invalidTiers = (message: string, details?: string[]) =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.INVALID_CANCELLATION_TIERS, message, details)

/** The `details` entry of the no-show fee row in 400 INVALID_CANCELLATION_TIERS. */
const NO_SHOW_ROW = 'noShow'

const notFound = (message: string) => new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, message)

/**
 * 400 INVALID_COURT_LIMIT (design §18.3): an override sits above the centre's value, or it would never apply. `details`
 * names the 0-based positions of the offending `courtLimit.groups` rows.
 */
function assertValidCourtLimit(courtLimit: NonNullable<SaveBookingRulesDto['courtLimit']>): void {
  const rows = courtLimit.groups.flatMap((group, index) => (group.limit <= courtLimit.centre ? [String(index)] : []))
  if (rows.length > 0)
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      ErrorCodeEnum.INVALID_COURT_LIMIT,
      "A group's court limit must be above the centre's.",
      rows,
    )
}

/**
 * 400 INVALID_CANCELLATION_TIERS: thresholds distinct after normalisation to minutes, and a percent fee at most 100 %.
 * `details` names the offending rows so the form rings each of them: the 0-based request positions of the tiers, and
 * `noShow` for the no-show fee.
 */
function assertValidTiers(tiers: TierValues[], noShow: PolicyContent['noShow']): void {
  const positions = new Map<number, number[]>()
  tiers.forEach((tier, index) => {
    const minutes = thresholdMinutes(tier)
    positions.set(minutes, [...(positions.get(minutes) ?? []), index])
  })
  const duplicates = [...positions.values()].filter((indexes) => indexes.length > 1).flat()
  if (duplicates.length > 0) {
    throw invalidTiers('Cancellation tiers share a threshold.', duplicates.sort((a, b) => a - b).map(String))
  }
  const overPercent = (fee: PolicyContent['noShow']) => fee.feeKind === FeeKind.percent && fee.feeValue > PERCENT_MAX
  const rows = [
    ...tiers.flatMap((tier, index) => (overPercent(tier) ? [String(index)] : [])),
    ...(overPercent(noShow) ? [NO_SHOW_ROW] : []),
  ]
  if (rows.length > 0) throw invalidTiers('A percentage fee must be between 0 and 100 %.', rows)
}

/** The audit record of a policy version's content (ids, minutes and amounts only). */
const auditContent = (content: PolicyContent): Record<string, unknown> => ({
  refundTarget: content.refundTarget,
  tiers: content.tiers,
  noShow: content.noShow,
})

const sameContent = (a: PolicyContent, b: PolicyContent): boolean =>
  JSON.stringify(auditContent(a)) === JSON.stringify(auditContent(b))

/**
 * BKG-4, BKG-5, BKG-6, BKG-7: the centre's booking rules (customer-booking design §2.4–2.6, §5.5). Runs in the request
 * transaction; the save takes the configuration lock first (it writes activities and customer groups too) and writes
 * and audits only what changed.
 */
@Injectable()
export class BookingRulesService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: ConfigScope,
    private readonly centres: CentreContextStore,
    private readonly audit: AuditService,
    private readonly mapper: BookingRulesMapper,
    private readonly kiosks: KiosksService,
  ) {}

  async get(): Promise<BookingRulesDto> {
    const centreId = this.scope.centreId()
    const settings = await this.txHost.tx.centreSettings.findUniqueOrThrow({ where: { centreId } })
    const policy = await this.currentPolicy()
    const activities = await this.txHost.tx.activity.findMany(LIVE_BY_SORT_ORDER)
    const groups = await this.txHost.tx.customerGroup.findMany(LIVE_BY_SORT_ORDER)
    const limits = await this.txHost.tx.customerGroup.findMany(LIVE_GROUP_LIMITS)
    const trustedProfileCount = await this.txHost.tx.customerProfile.count({
      where: { trustedPayLater: true, deletedAt: null },
    })
    const centre = this.centres.get()
    if (!centre) throw new Error('A booking rules route needs a resolved centre (CentreScope required).')
    return this.mapper.mapBookingRulesToDto(settings, {
      currency: centre.currency,
      policy,
      activityIds: activities.filter((activity) => activity.payLaterAllowed).map((activity) => activity.id),
      groupIds: groups.filter((group) => group.payLaterAllowed).map((group) => group.id),
      trustedProfileCount,
      courtLimitGroups: limits.flatMap((group) =>
        group.maxCourtsAtOnce === null ? [] : [{ id: group.id, maxCourtsAtOnce: group.maxCourtsAtOnce }],
      ),
      creditOn: centre.modules.credit,
      kiosks: await this.kiosks.getLive(),
      offBlockedByBenefit: await this.offBlockedByBenefit(),
    })
  }

  /** Money goes back the way it came only where a gateway can carry it (payments design §4). */
  private async hasGatewayAccount(): Promise<boolean> {
    return (await this.txHost.tx.paymentGatewayAccount.count({ where: { archivedAt: null } })) > 0
  }

  /**
   * The whole form. Validated before anything is written: the tiers (400), the court limits (400), the refund target
   * (409), the pay-later ids and the court-limit groups (404 unknown or foreign, 409 archived or the default group),
   * the mode `off` against benefit cards (409, benefit-cards design §2.6). With Kredit off, credit is no target (409);
   * with Check-in off, `checkIn` is ignored, so the stored mode comes back when the module does (centre modules §7.3);
   * with Kredit off, the top-up rule can only be turned off or kept (409, plan §1).
   * Then the changed settings, the changed pay-later flags, the changed group court limits and, when the tiers, the
   * no-show fee or the target changed, a superseding policy version.
   */
  async save(dto: SaveBookingRulesDto): Promise<BookingRulesDto> {
    await this.scope.lock()
    const content = this.mapper.mapPolicyContentFromDto(dto)
    assertValidTiers(
      dto.cancellation.tiers.map((tier) => this.mapper.mapTierFromDto(tier)),
      content.noShow,
    )
    if (dto.courtLimit) assertValidCourtLimit(dto.courtLimit)
    const modules = this.centres.modules()
    if (content.refundTarget === RefundTarget.credit && !modules.credit) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.REFUND_TARGET_UNAVAILABLE,
        'Refunds to credit are not available at this centre.',
      )
    }
    if (content.refundTarget !== RefundTarget.credit && !(await this.hasGatewayAccount())) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.REFUND_TARGET_UNAVAILABLE,
        'Refunds to the original payment method are available once online payments are enabled.',
      )
    }
    if (dto.topUpRule && !modules.credit) await this.assertTopUpRuleKept(dto.topUpRule)
    await this.assertPayLaterIds(dto.payLater.activityIds, dto.payLater.groupIds)
    const courtLimitGroups = dto.courtLimit?.groups ?? null
    if (courtLimitGroups)
      await this.assertGroups(
        courtLimitGroups.map((group) => group.groupId),
        {
          archived: 'An archived customer group cannot allow more courts at once.',
          isDefault: "The centre's court limit applies to everyone; set it there, not on the default customer group.",
        },
      )
    if (modules.checkIn && dto.checkIn?.mode === CheckInModeEnum.OFF && (await this.offBlockedByBenefit())) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.BENEFIT_NEEDS_CHECK_IN,
        'Check-in cannot be turned off while a benefit card provider is enabled or a booking has unconfirmed cards.',
      )
    }
    await this.saveSettings(dto)
    await this.savePayLater(dto.payLater.activityIds, dto.payLater.groupIds)
    if (courtLimitGroups) await this.saveGroupCourtLimits(courtLimitGroups)
    await this.savePolicy(content)
    return this.get()
  }

  /**
   * Benefit-cards design §2.6: under `off` nothing can be confirmed and the sweep completes everything, so a provider
   * that is on, or a booking still waiting for its cards to be confirmed (under a provider now off too), rules it out.
   * The tables are read through Prisma only (depcruise `benefit-cards-public-surface`); a save calls this under its lock.
   */
  private async offBlockedByBenefit(): Promise<boolean> {
    const provider = await this.txHost.tx.benefitProvider.findFirst({ where: { enabled: true }, select: { id: true } })
    if (provider !== null) return true
    const use = await this.txHost.tx.benefitCardUse.findFirst({
      where: {
        cardsUsed: null,
        booking: { status: { in: [BookingStatus.confirmed_unpaid, BookingStatus.confirmed_paid] } },
      },
      select: { id: true },
    })
    return use !== null
  }

  /**
   * Plan §1: the rule asks for credit, so with Kredit off it can't be turned on or changed (409); turning it off, or
   * sending it as stored (a whole-form save of another field), is fine.
   */
  private async assertTopUpRuleKept(rule: NonNullable<SaveBookingRulesDto['topUpRule']>): Promise<void> {
    if (rule.mode === TopUpRuleModeEnum.OFF) return
    const stored = await this.txHost.tx.centreSettings.findUniqueOrThrow({
      where: { centreId: this.scope.centreId() },
      select: { topUpRuleMode: true, topUpRuleMinor: true },
    })
    if (TOP_UP_RULE_MODES[stored.topUpRuleMode] === rule.mode && stored.topUpRuleMinor === rule.amountMinor) return
    throw new AppException(
      HttpStatus.CONFLICT,
      ErrorCodeEnum.TOP_UP_RULE_NEEDS_CREDIT,
      'Asking for a top-up before booking needs credit, which is not available at this centre.',
    )
  }

  private currentPolicy(): Promise<PolicyWithTiers> {
    return this.txHost.tx.cancellationPolicy.findFirstOrThrow({
      where: { archivedAt: null },
      include: { tiers: { orderBy: { id: 'asc' } } },
    })
  }

  private async assertPayLaterIds(activityIds: string[], groupIds: string[]): Promise<void> {
    const activities = await this.txHost.tx.activity.findMany({
      where: { id: { in: activityIds } },
      select: { archivedAt: true },
    })
    if (activities.length !== activityIds.length) throw notFound('The activity was not found.')
    if (activities.some((activity) => activity.archivedAt !== null)) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CATALOGUE_ITEM_ARCHIVED,
        'An archived activity cannot offer pay later.',
      )
    }
    await this.assertGroups(groupIds, {
      archived: 'An archived customer group cannot offer pay later.',
      isDefault: 'Pay later for everyone is set per activity, not on the default customer group.',
    })
  }

  /** Live groups of this centre other than the default one: 404 unknown or foreign, 409 archived, 409 the default. */
  private async assertGroups(groupIds: string[], messages: { archived: string; isDefault: string }): Promise<void> {
    const groups = await this.txHost.tx.customerGroup.findMany({
      where: { id: { in: groupIds } },
      select: { archivedAt: true, joinRule: true },
    })
    if (groups.length !== groupIds.length) throw notFound('The customer group was not found.')
    if (groups.some((group) => group.archivedAt !== null))
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CUSTOMER_GROUP_ARCHIVED, messages.archived)
    if (groups.some((group) => group.joinRule === GroupJoinRule.automatic))
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.DEFAULT_GROUP_LOCKED, messages.isDefault)
  }

  /**
   * Design §18.2: the listed live groups get their override, every other live group loses its own; each change is
   * audited on its group (live values, ADR-0006 (d): existing holds stay).
   */
  private async saveGroupCourtLimits(limits: { groupId: string; limit: number }[]): Promise<void> {
    const updatedBy = this.scope.updatedBy()
    const groups = await this.txHost.tx.customerGroup.findMany(LIVE_GROUP_LIMITS)
    for (const group of groups) {
      const maxCourtsAtOnce = limits.find((limit) => limit.groupId === group.id)?.limit ?? null
      if (group.maxCourtsAtOnce === maxCourtsAtOnce) continue
      await this.txHost.tx.customerGroup.update({ where: { id: group.id }, data: { maxCourtsAtOnce, updatedBy } })
      await this.audit.record(this.txHost.tx, {
        entityType: 'CustomerGroup',
        entityId: group.id,
        oldValues: { maxCourtsAtOnce: group.maxCourtsAtOnce },
        newValues: { maxCourtsAtOnce },
      })
    }
  }

  /** Live values (ADR-0006 (d)): a hold created after the change gets the new hold time, an existing one keeps its own. */
  private async saveSettings(dto: SaveBookingRulesDto): Promise<void> {
    const centreId = this.scope.centreId()
    const settings = await this.txHost.tx.centreSettings.findUniqueOrThrow({ where: { centreId } })
    const fields = this.mapper.createBookingSettingsFromDto(dto, {
      ...settings,
      checkInOn: this.centres.modules().checkIn,
      now: new Date(),
    })
    const changed = SETTINGS_FIELDS.filter((field) => settings[field] !== fields[field])
    if (changed.length === 0) return
    await this.txHost.tx.centreSettings.update({
      where: { centreId },
      data: { ...fields, updatedBy: this.scope.updatedBy() },
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'CentreSettings',
      entityId: settings.id,
      oldValues: Object.fromEntries(changed.map((field) => [field, settings[field]])),
      newValues: Object.fromEntries(changed.map((field) => [field, fields[field]])),
    })
  }

  /** The listed live items get the flag, every other live item loses it; each flip is audited on its item. */
  private async savePayLater(activityIds: string[], groupIds: string[]): Promise<void> {
    const updatedBy = this.scope.updatedBy()
    const activities = await this.txHost.tx.activity.findMany(LIVE_BY_SORT_ORDER)
    for (const activity of activities.filter((item) => item.payLaterAllowed !== activityIds.includes(item.id))) {
      const payLaterAllowed = !activity.payLaterAllowed
      await this.txHost.tx.activity.update({ where: { id: activity.id }, data: { payLaterAllowed, updatedBy } })
      await this.recordPayLater('Activity', activity.id, payLaterAllowed)
    }
    const groups = await this.txHost.tx.customerGroup.findMany(LIVE_BY_SORT_ORDER)
    for (const group of groups.filter((item) => item.payLaterAllowed !== groupIds.includes(item.id))) {
      const payLaterAllowed = !group.payLaterAllowed
      await this.txHost.tx.customerGroup.update({ where: { id: group.id }, data: { payLaterAllowed, updatedBy } })
      await this.recordPayLater('CustomerGroup', group.id, payLaterAllowed)
    }
  }

  private recordPayLater(entityType: 'Activity' | 'CustomerGroup', entityId: string, payLaterAllowed: boolean) {
    return this.audit.record(this.txHost.tx, {
      entityType,
      entityId,
      oldValues: { payLaterAllowed: !payLaterAllowed },
      newValues: { payLaterAllowed },
    })
  }

  /**
   * ADR-0006: a changed policy is never edited in place. The current version is archived and a superseding one inserted
   * with its tiers, in this transaction; bookings keep the version they were held under (XC-26). A concurrent save that
   * slipped past the lock fails on the partial unique `booking_cancellation_policy_one_current`: 409 CONFLICT here, and
   * the request transaction rolls back every write of the save.
   */
  private async savePolicy(content: PolicyContent): Promise<void> {
    const current = await this.currentPolicy()
    const before = this.mapper.mapPolicyToContent(current)
    if (sameContent(before, content)) return
    const updatedBy = this.scope.updatedBy()
    const { archived, created } = await this.supersede(current.id, content, updatedBy)
    await this.audit.record(this.txHost.tx, {
      entityType: 'CancellationPolicy',
      entityId: current.id,
      oldValues: { archivedAt: null },
      newValues: { archivedAt: archived.archivedAt },
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'CancellationPolicy',
      entityId: created.id,
      oldValues: null,
      newValues: { supersedesId: current.id, ...auditContent(content) },
    })
  }

  /** Archive first, then insert: the partial unique never sees two current versions from this save. */
  private async supersede(currentId: string, content: PolicyContent, updatedBy: string) {
    try {
      const archived = await this.txHost.tx.cancellationPolicy.update({
        where: { id: currentId },
        data: { archivedAt: new Date(), updatedBy },
      })
      const created = await this.txHost.tx.cancellationPolicy.create({
        data: this.mapper.createCancellationPolicyFromDto(content, {
          centreId: this.scope.centreId(),
          supersedesId: currentId,
          updatedBy,
        }),
      })
      return { archived, created }
    } catch (err: unknown) {
      // A concurrent save that slipped past the lock inserted its version first (`booking_cancellation_policy_one_current`).
      if (uniqueViolationFields(err) !== null) {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCodeEnum.CONFLICT,
          'The booking rules were saved concurrently; reload and try again.',
        )
      }
      throw err
    }
  }
}
