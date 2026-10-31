import { Injectable } from '@nestjs/common'

import { ActorKind } from '../../../generated/prisma'
import { localPartsOf } from '../../catalogue/availability/local-time'
import type { AuditedEntity } from '../audit.service'
import { AUDIT_CATEGORIES } from './audit-categories'
import { FlatChange, flattenChanges } from './audit-changes'
import { AuditLogObjectDto, AuditLogRowDto } from './audit-log.dto'
import {
  ActorKindEnum,
  AuditActionEnum,
  AuditCategoryEnum,
  AuditChangeKindEnum,
  AuditObjectEnum,
} from './audit-log.enum'
import { RawLogRow } from './audit-log.repository'
import { AuditCsvRow } from './audit-log-csv'

/** A customer as the log names them: the survivor after a merge. */
export interface LogCustomer {
  id: string
  name: string | null
  customerNumber: string
}

export interface LogBooking {
  customerId: string
  resourceId: string
  activityId: string
  startsAt: Date
  /** `startsAt`'s day in the centre's calendar. */
  date: string
}

/** Where a move ended: the next move's start, else the booking now. Keyed by the event's id. */
export interface MoveTarget {
  resourceId: string
  startsAt: Date
}

/** What a row needs resolved, read once per page and entity type by the service; no database here. */
export interface AuditLogExtra {
  /** Short names per account id of the centre's memberships. */
  actors: ReadonlyMap<string, string | null>
  customers: ReadonlyMap<string, LogCustomer>
  bookings: ReadonlyMap<string, LogBooking>
  moves: ReadonlyMap<string, MoveTarget>
  /** Current names per `labelKey`. */
  labels: ReadonlyMap<string, string>
  /** The members on the page who were invited and have not activated yet: there, but with no name to show. */
  pendingStaff: ReadonlySet<string>
}

export const labelKey = (entity: string, id: string): string => `${entity}:${id}`

/** The entities the service reads a name for; any other has no name of its own, and its action says what it is. */
export const LABELLED_OBJECTS = {
  PriceList: AuditObjectEnum.PRICE_LIST,
  Activity: AuditObjectEnum.ACTIVITY,
  StaffMember: AuditObjectEnum.STAFF,
  Resource: AuditObjectEnum.OTHER,
  AddOn: AuditObjectEnum.OTHER,
  CustomerGroup: AuditObjectEnum.OTHER,
  BenefitProvider: AuditObjectEnum.OTHER,
} as const satisfies Partial<Record<AuditedEntity, AuditObjectEnum>>

export type LabelledEntity = keyof typeof LABELLED_OBJECTS

const isLabelled = (entity: string): entity is LabelledEntity => entity in LABELLED_OBJECTS

const STATUS_ACTIONS: Readonly<Record<string, AuditActionEnum>> = {
  cancelled: AuditActionEnum.BOOKING_CANCELLED,
  no_show: AuditActionEnum.BOOKING_NO_SHOW,
  checked_in: AuditActionEnum.BOOKING_CHECKED_IN,
  completed: AuditActionEnum.BOOKING_COMPLETED,
  expired: AuditActionEnum.BOOKING_EXPIRED,
}

const EVENT_ACTIONS: Readonly<Record<string, AuditActionEnum>> = {
  created: AuditActionEnum.BOOKING_CREATED,
  moved: AuditActionEnum.BOOKING_MOVED,
  hold_released: AuditActionEnum.BOOKING_HOLD_RELEASED,
  fee_waived: AuditActionEnum.BOOKING_FEE_WAIVED,
  limit_lifted: AuditActionEnum.BOOKING_LIMIT_LIFTED,
}

/** Every stored action as its wire value; `audit-log-read.e2e-spec.ts` keeps the enum complete, so a miss is a bug. */
const ACTIONS: ReadonlyMap<string, AuditActionEnum> = new Map(
  Object.values(AuditActionEnum).map((action) => [action, action]),
)

function actionNamed(name: string): AuditActionEnum {
  const action = ACTIONS.get(name)
  if (!action) throw new Error(`${name} is not an AuditActionEnum value.`)
  return action
}

const ACTOR_KINDS: Record<ActorKind, ActorKindEnum> = {
  customer: ActorKindEnum.CUSTOMER,
  staff: ActorKindEnum.STAFF,
  platform_admin: ActorKindEnum.PLATFORM_ADMIN,
  system: ActorKindEnum.SYSTEM,
  import: ActorKindEnum.IMPORT,
}

const CHECK_IN_UNDONE = 'check_in_undone'
/** The amounts a booking event's details carry (`IS_MONEY` reads the first two). */
const EVENT_AMOUNTS = ['feeMinor', 'refundMinor', 'waivedFeeMinor'] as const

type Values = Record<string, unknown>

const valuesOf = (row: RawLogRow): Values => (row.new_values ?? row.old_values ?? {}) as Values
const stringOf = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const numberOf = (value: unknown): number | null => (typeof value === 'number' ? value : null)

const pad = (value: number): string => String(value).padStart(2, '0')

/** The row's whole id, as the wire and `moves` carry it. */
const rowId = (row: RawLogRow): string => `${row.source}:${row.id.toString()}`

/** The profile an audit entry is about, as stored; the service resolves it to the survivor (design §2.2, T1 notes). */
function entryCustomerId(row: RawLogRow): string | null {
  const values = valuesOf(row)
  if (row.kind === 'CustomerProfile' || row.kind === 'CustomerErasure') return row.object_id
  if (row.kind === 'CustomerNote' || row.kind === 'CustomerGroupMembership') return stringOf(values.customerProfileId)
  if (row.kind === 'CustomerDuplicateDismissal') return stringOf(values.profileAId)
  return null
}

/** The group a customer export was limited to, as stored; null for the whole list. */
export const exportGroupId = (row: RawLogRow): string | null => stringOf(valuesOf(row).groupId)

/** The profile a row names, as stored, for the service's one read of customers. */
export function storedCustomerId(row: RawLogRow): string | null {
  if (row.source === 'audit') return entryCustomerId(row)
  return row.source === 'view' ? row.object_id : null
}

function auditVerb(row: RawLogRow): 'created' | 'changed' | 'deleted' {
  if (row.old_values === null) return 'created'
  return row.new_values === null ? 'deleted' : 'changed'
}

function eventAction(row: RawLogRow): AuditActionEnum {
  if (row.kind !== 'status_changed') return EVENT_ACTIONS[row.kind] ?? AuditActionEnum.BOOKING_STATUS_CHANGED
  if (stringOf(valuesOf(row).reason) === CHECK_IN_UNDONE) return AuditActionEnum.BOOKING_CHECK_IN_UNDONE
  return STATUS_ACTIONS[row.to_status ?? ''] ?? AuditActionEnum.BOOKING_STATUS_CHANGED
}

function categoryOf(row: RawLogRow): AuditCategoryEnum {
  if (row.source === 'view') return AuditCategoryEnum.CUSTOMERS
  if (row.source === 'event') return row.money ? AuditCategoryEnum.MONEY : AuditCategoryEnum.BOOKINGS
  return AUDIT_CATEGORIES[row.kind as AuditedEntity]
}

/**
 * A view row has no actor kind of its own: a support grant is the platform's, a null actor on an export is a customer's
 * own copy (GDPR §2.5), anything else is staff, read as "Smazaný účet" once the account is gone.
 */
function actorKindOf(row: RawLogRow): ActorKindEnum {
  if (row.actor_kind !== null) return ACTOR_KINDS[row.actor_kind]
  if (row.support_grant_id !== null) return ActorKindEnum.PLATFORM_ADMIN
  return row.actor_account_id === null && row.kind === 'export' ? ActorKindEnum.CUSTOMER : ActorKindEnum.STAFF
}

const moneyChange = (field: string, from: number | null, to: number | null): FlatChange => ({
  field,
  kind: AuditChangeKindEnum.MONEY,
  from: from === null ? null : String(from),
  to: to === null ? null : String(to),
})

/** Model↔DTO for the log (design §4): stored values to rows, with what `AuditLogExtra` resolved. */
@Injectable()
export class AuditLogMapper {
  toRow(row: RawLogRow, extra: AuditLogExtra, cap: number): AuditLogRowDto {
    const { changes, more } = this.changesOf(row, extra, cap)
    const kind = actorKindOf(row)
    return {
      id: rowId(row),
      at: row.created_at,
      category: categoryOf(row),
      action: this.actionOf(row),
      actor: {
        kind,
        name: kind === ActorKindEnum.STAFF ? (extra.actors.get(row.actor_account_id ?? '') ?? null) : null,
      },
      object: this.objectOf(row, extra),
      changes,
      moreChanges: more,
    }
  }

  /** The file's row (design §2.2): the wire row without its label, with the customer's number, on the centre's clock. */
  toCsvRow(row: AuditLogRowDto, extra: AuditLogExtra, timezone: string): AuditCsvRow {
    const { date, minute } = localPartsOf(row.at, timezone)
    const seconds = pad(row.at.getUTCSeconds())
    const customer = row.object.customerId === null ? undefined : extra.customers.get(row.object.customerId)
    return {
      time: `${date} ${pad(Math.floor(minute / 60))}:${pad(minute % 60)}:${seconds}`,
      actor: row.actor.name ?? row.actor.kind,
      action: row.action,
      objectType: row.object.type,
      objectId: row.object.id,
      customerNumber: customer?.customerNumber ?? null,
      changes: row.changes,
    }
  }

  private actionOf(row: RawLogRow): AuditActionEnum {
    if (row.source === 'event') return eventAction(row)
    if (row.source === 'view') return actionNamed(`View.${row.kind}`)
    return actionNamed(`${row.kind}.${auditVerb(row)}`)
  }

  private changesOf(row: RawLogRow, extra: AuditLogExtra, cap: number): { changes: FlatChange[]; more: number } {
    if (row.source === 'view') return { changes: [], more: 0 }
    if (row.source === 'audit') {
      const flat = flattenChanges(row.old_values, row.new_values, cap)
      return { changes: [...flat.changes, ...this.exportGroup(row, extra)], more: flat.more }
    }
    const changes = this.eventChanges(row, extra)
    return { changes: changes.slice(0, cap), more: Math.max(0, changes.length - cap) }
  }

  /** A customer export stores its group's id; the name is read now (G-A1 "skupina Studenti"), so it stays current. */
  private exportGroup(row: RawLogRow, extra: AuditLogExtra): FlatChange[] {
    const groupId = row.kind === 'CustomerExport' ? exportGroupId(row) : null
    const name = groupId === null ? undefined : extra.labels.get(labelKey('CustomerGroup', groupId))
    return name === undefined ? [] : [{ field: 'group', kind: AuditChangeKindEnum.TEXT, from: null, to: name }]
  }

  /** Amounts and a move's way from → to; `details`' other keys (a free-text reason above all) are not for the log. */
  private eventChanges(row: RawLogRow, extra: AuditLogExtra): FlatChange[] {
    const details = valuesOf(row)
    const amounts = EVENT_AMOUNTS.flatMap((key) => {
      const amount = numberOf(details[key])
      return amount !== null && amount > 0 ? [moneyChange(key, null, amount)] : []
    })
    if (row.kind !== 'moved') return amounts
    const target = extra.moves.get(rowId(row))
    const from = stringOf(details.fromResourceId)
    const label = (id: string | null) => (id === null ? null : (extra.labels.get(labelKey('Resource', id)) ?? null))
    const place: FlatChange[] = [
      { field: 'resource', kind: AuditChangeKindEnum.TEXT, from: label(from), to: label(target?.resourceId ?? null) },
      {
        field: 'startsAt',
        kind: AuditChangeKindEnum.DATE,
        from: stringOf(details.fromStartsAt),
        to: target?.startsAt.toISOString() ?? null,
      },
    ]
    const fromTotal = numberOf(details.fromTotalMinor)
    const toTotal = numberOf(details.toTotalMinor)
    const total = fromTotal === toTotal ? [] : [moneyChange('totalMinor', fromTotal, toTotal)]
    return [...place.filter((change) => change.from !== change.to), ...total, ...amounts]
  }

  private objectOf(row: RawLogRow, extra: AuditLogExtra): AuditLogObjectDto {
    if (row.source === 'event') return this.bookingObject(row, extra)
    const stored = storedCustomerId(row)
    if (stored !== null) return this.customerObject(row, stored, extra)
    if (!isLabelled(row.kind))
      return { type: AuditObjectEnum.OTHER, id: row.object_id, label: null, deleted: false, customerId: null }
    if (row.kind === 'StaffMember' && extra.pendingStaff.has(row.object_id))
      return { type: AuditObjectEnum.STAFF, id: row.object_id, label: null, deleted: false, customerId: null }
    const label = extra.labels.get(labelKey(row.kind, row.object_id)) ?? null
    return label === null
      ? { type: AuditObjectEnum.OTHER, id: row.object_id, label: null, deleted: true, customerId: null }
      : { type: LABELLED_OBJECTS[row.kind], id: row.object_id, label, deleted: false, customerId: null }
  }

  private bookingObject(row: RawLogRow, extra: AuditLogExtra): AuditLogObjectDto {
    const booking = extra.bookings.get(row.object_id)
    const customer = booking ? extra.customers.get(booking.customerId) : undefined
    return {
      type: AuditObjectEnum.BOOKING,
      id: row.object_id,
      label: customer?.name ?? null,
      deleted: false,
      customerId: customer?.id ?? null,
      ...(booking && { bookingSlot: { date: booking.date, activityId: booking.activityId } }),
    }
  }

  /** A deleted note has no label (the drawn "Smazaný záznam") but stays the customer's row, so the filter finds it. */
  private customerObject(row: RawLogRow, stored: string, extra: AuditLogExtra): AuditLogObjectDto {
    const customer = extra.customers.get(stored)
    if (!customer || (row.kind === 'CustomerNote' && row.new_values === null))
      return {
        type: AuditObjectEnum.OTHER,
        id: row.object_id,
        label: null,
        deleted: true,
        customerId: customer?.id ?? null,
      }
    return {
      type: AuditObjectEnum.CUSTOMER,
      id: customer.id,
      label: customer.name,
      deleted: false,
      customerId: customer.id,
    }
  }
}
