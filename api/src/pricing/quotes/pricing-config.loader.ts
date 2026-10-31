import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { GroupJoinRule, PriceListStatus } from '../../../generated/prisma'
import { AvailabilityService } from '../../catalogue/availability/availability.service'
import { fromLocalDate, LocalDate, localPartsOf, toLocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import type { PricingConfig, PricingList, QuoteMembership } from '../engine/pricing.types'

const MINUTE_MS = 60_000

/** What one quote prices: the booked activity and resource, the slot window, the add-ons and whose memberships count. */
export interface PricingConfigInput {
  activityId: string
  resourceId: string
  startsAt: Date
  minutes: number
  addOns: readonly { addOnId: string; quantity: number }[]
  /** null: a guest or a walk-in (the default group alone). */
  customerProfileId: string | null
  /** The customer route: only add-ons offered online (else 400 ADD_ON_NOT_OFFERED). */
  onlineOnly: boolean
}

/** The engine input plus what the answer shows beside it. */
export interface LoadedPricingConfig {
  config: PricingConfig
  memberships: QuoteMembership[]
  groupNames: ReadonlyMap<string, string>
}

const archived = (message: string) =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CATALOGUE_ITEM_ARCHIVED, message)
const notOffered = (message: string) =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.ADD_ON_NOT_OFFERED, message)

/**
 * Builds one `PricingConfig` from the request's tenant transaction in seven reads (pricing design §5): activity;
 * resource with its activities; the activity's published lists covering the slot dates with rows, cells and
 * surcharges; groups; the profile's memberships; add-ons; public holidays (through `AvailabilityService`, which reads
 * the soft-deleted exceptions with `deletedAt: null`). Reads only: a quote takes no lock and writes nothing. Pricing
 * reads catalogue tables read-only; RLS keeps every read to the centre, so a foreign id answers 404 (XC-3).
 */
@Injectable()
export class PricingConfigLoader {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly centres: CentreContextStore,
    private readonly availability: AvailabilityService,
  ) {}

  async load(input: PricingConfigInput): Promise<LoadedPricingConfig> {
    const centre = this.centres.get()
    if (!centre) throw new Error('A quote needs a resolved centre (CentreScope required).')
    const tx = this.txHost.tx
    const activity = await this.liveActivity(input.activityId)
    const resource = await tx.resource.findUniqueOrThrow({
      where: { id: input.resourceId },
      select: {
        id: true,
        surface: true,
        indoor: true,
        floodlights: true,
        archivedAt: true,
        activities: { select: { activityId: true } },
      },
    })
    if (resource.archivedAt) throw archived('The resource is archived.')
    if (!resource.activities.some((link) => link.activityId === activity.id))
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.RESOURCE_NOT_FOR_ACTIVITY,
        'The resource does not serve this activity.',
      )
    if (input.minutes % activity.slotMinutes !== 0)
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.INVALID_BOOKING_LENGTHS,
        `The length must be a multiple of the ${String(activity.slotMinutes)}-minute slot.`,
      )
    const addOns = await this.loadAddOns(input, activity.id)

    // The local dates of the first and the last slot's start: at most two, a booking is ≤ 480 minutes.
    const lastSlotStart = new Date(input.startsAt.getTime() + (input.minutes - activity.slotMinutes) * MINUTE_MS)
    const [first, last] = [
      localPartsOf(input.startsAt, centre.timezone).date,
      localPartsOf(lastSlotStart, centre.timezone).date,
    ]
    const shared = await this.loadShared(activity, first, last, input.customerProfileId)
    return {
      config: {
        ...shared.base,
        resource: {
          id: resource.id,
          surface: resource.surface,
          indoor: resource.indoor,
          floodlights: resource.floodlights,
        },
        addOns,
      },
      memberships: shared.memberships,
      groupNames: shared.groupNames,
    }
  }

  /**
   * One load for many resources of one activity (customer-booking design §5.1, `priceSlots`): the lists, groups,
   * memberships and holidays of `first`…`last` once, the resource attributes per resource. No add-ons. The caller passes
   * resources that serve the activity (the availability resolver's); an archived activity answers 409 as `load` does.
   */
  async loadForResources(input: {
    activityId: string
    resourceIds: readonly string[]
    first: LocalDate
    last: LocalDate
    customerProfileId: string | null
  }): Promise<{ configs: Map<string, PricingConfig>; memberships: QuoteMembership[] }> {
    const tx = this.txHost.tx
    const activity = await this.liveActivity(input.activityId)
    const resources = await tx.resource.findMany({
      where: { id: { in: [...input.resourceIds] } },
      select: { id: true, surface: true, indoor: true, floodlights: true },
      orderBy: { id: 'asc' },
    })
    // RLS hides another centre's courts: a foreign or unknown id is a 404 (XC-3), never a missing config later.
    if (resources.length !== new Set(input.resourceIds).size)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCodeEnum.NOT_FOUND,
        'A resource of the slot prices was not found.',
      )
    const shared = await this.loadShared(activity, input.first, input.last, input.customerProfileId)
    const configs = new Map(
      resources.map((resource) => [resource.id, { ...shared.base, resource, addOns: [] } satisfies PricingConfig]),
    )
    return { configs, memberships: shared.memberships }
  }

  /** The priced activity: unknown or foreign → 404 (XC-3), archived → 409 CATALOGUE_ITEM_ARCHIVED. */
  private async liveActivity(activityId: string): Promise<{ id: string; slotMinutes: number }> {
    const activity = await this.txHost.tx.activity.findUniqueOrThrow({
      where: { id: activityId },
      select: { id: true, slotMinutes: true, archivedAt: true },
    })
    if (activity.archivedAt) throw archived('The activity is archived.')
    return { id: activity.id, slotMinutes: activity.slotMinutes }
  }

  /** Everything of a config but the resource and the add-ons, for the slot dates `first`…`last`. */
  private async loadShared(
    activity: { id: string; slotMinutes: number },
    first: LocalDate,
    last: LocalDate,
    customerProfileId: string | null,
  ): Promise<{
    base: Omit<PricingConfig, 'resource' | 'addOns'>
    memberships: QuoteMembership[]
    groupNames: ReadonlyMap<string, string>
  }> {
    const centre = this.centres.get()
    if (!centre) throw new Error('A quote needs a resolved centre (CentreScope required).')
    const tx = this.txHost.tx
    const priceLists = await this.loadPublishedLists(activity.id, first, last)
    const groups = await tx.customerGroup.findMany({
      select: { id: true, name: true, sortOrder: true, joinRule: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    })
    // A deploy-window gap (pricing T1 review): without its `automatic` group a centre has no default price at all.
    if (!groups.some((group) => group.joinRule === GroupJoinRule.automatic))
      throw new Error(`Centre ${centre.id} has no default (automatic) customer group: run the pricing backfill.`)
    const memberships = customerProfileId === null ? [] : await this.loadMemberships(customerProfileId, first, last)
    const holidays = await this.availability.publicHolidays(tx, first, last)
    return {
      base: {
        timezone: centre.timezone,
        currency: centre.currency,
        activity: { id: activity.id, slotMinutes: activity.slotMinutes },
        publicHolidays: new Set(holidays),
        priceLists,
        groups: groups.map((group) => ({
          id: group.id,
          sortOrder: group.sortOrder,
          isDefault: group.joinRule === GroupJoinRule.automatic,
        })),
        discounts: [],
      },
      memberships,
      groupNames: new Map(groups.map((group) => [group.id, group.name])),
    }
  }

  /** The requested add-ons: unknown or foreign → 404, archived → 409, another activity's or offline-only → 400. */
  private async loadAddOns(input: PricingConfigInput, activityId: string): Promise<PricingConfig['addOns']> {
    if (input.addOns.length === 0) return []
    const ids = input.addOns.map((addOn) => addOn.addOnId)
    const rows = await this.txHost.tx.addOn.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        activityId: true,
        name: true,
        unit: true,
        priceMinor: true,
        onlineEnabled: true,
        vatRateBp: true,
        archivedAt: true,
      },
    })
    if (rows.length !== ids.length)
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'An add-on of the quote was not found.')
    for (const row of rows) {
      if (row.activityId !== activityId) throw notOffered('The add-on is not offered for this activity.')
      if (row.archivedAt) throw archived('The add-on is archived.')
      if (input.onlineOnly && !row.onlineEnabled) throw notOffered('The add-on is offered at the reception only.')
    }
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      unit: row.unit,
      priceMinor: row.priceMinor,
      vatRateBp: row.vatRateBp,
    }))
  }

  /** The activity's published lists valid on any slot date, with rows (by band start), cells and surcharges. */
  private async loadPublishedLists(activityId: string, first: LocalDate, last: LocalDate): Promise<PricingList[]> {
    const lists = await this.txHost.tx.priceList.findMany({
      where: {
        activityId,
        status: PriceListStatus.published,
        validFrom: { lte: fromLocalDate(last) },
        OR: [{ validTo: null }, { validTo: { gte: fromLocalDate(first) } }],
      },
      select: {
        id: true,
        validFrom: true,
        validTo: true,
        unit: true,
        vatRateBp: true,
        surfaceFilter: true,
        indoorFilter: true,
        rows: {
          select: {
            id: true,
            weekdays: true,
            publicHoliday: true,
            startMinute: true,
            endMinute: true,
            cells: { select: { groupId: true, amountMinor: true } },
          },
          orderBy: [{ startMinute: 'asc' }, { id: 'asc' }],
        },
        surcharges: {
          select: {
            id: true,
            name: true,
            amountMinor: true,
            unit: true,
            weekdays: true,
            publicHoliday: true,
            fromMinute: true,
            toMinute: true,
            appliesIndoor: true,
            appliesFloodlit: true,
            appliesSurface: true,
          },
          orderBy: { id: 'asc' },
        },
      },
      orderBy: { id: 'asc' },
    })
    return lists.map(({ validFrom, validTo, rows, ...list }) => ({
      ...list,
      validFrom: toLocalDate(validFrom),
      validTo: validTo === null ? null : toLocalDate(validTo),
      rows: rows.map(({ cells, ...row }) => ({
        ...row,
        cells: new Map(cells.map((cell) => [cell.groupId, cell.amountMinor])),
      })),
    }))
  }

  /**
   * The profile's memberships overlapping the slot dates; revoked ones too, since revocation counts only from its
   * instant on (the engine compares it with `now`). An unknown or foreign profile → 404.
   */
  private async loadMemberships(
    customerProfileId: string,
    first: LocalDate,
    last: LocalDate,
  ): Promise<QuoteMembership[]> {
    const tx = this.txHost.tx
    await tx.customerProfile.findUniqueOrThrow({ where: { id: customerProfileId }, select: { id: true } })
    const rows = await tx.customerGroupMembership.findMany({
      where: {
        customerProfileId,
        validFrom: { lte: fromLocalDate(last) },
        OR: [{ validUntil: null }, { validUntil: { gte: fromLocalDate(first) } }],
      },
      select: { groupId: true, validFrom: true, validUntil: true, revokedAt: true },
      orderBy: [{ groupId: 'asc' }, { validFrom: 'asc' }],
    })
    return rows.map((row) => ({
      groupId: row.groupId,
      validFrom: toLocalDate(row.validFrom),
      validUntil: row.validUntil === null ? null : toLocalDate(row.validUntil),
      revokedAt: row.revokedAt,
    }))
  }
}
