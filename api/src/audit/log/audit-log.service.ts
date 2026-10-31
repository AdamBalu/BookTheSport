import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { BookingEventKind, PersonRelation, Prisma } from '../../../generated/prisma'
import {
  addDays,
  daysBetween,
  instantAt,
  LocalDate,
  localPartsOf,
  todayIn,
} from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { mergedProfileIds } from '../../customer/merged-profiles'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { AuditService } from '../audit.service'
import { AuditLogActorDto, AuditLogFilterDto, AuditLogQueryDto, AuditLogRowDto } from './audit-log.dto'
import {
  AuditLogExtra,
  AuditLogMapper,
  exportGroupId,
  labelKey,
  LABELLED_OBJECTS,
  LabelledEntity,
  LogBooking,
  LogCustomer,
  MoveTarget,
  storedCustomerId,
} from './audit-log.mapper'
import { AuditLogRepository, RawLogRow, ResolvedFilter, TenantTx } from './audit-log.repository'
import { toAuditCsv } from './audit-log-csv'

const CSV_TYPE = 'text/csv; charset=utf-8'
const DEFAULT_WINDOW_DAYS = 30
/** Design §2.2: mandatory, so counting stays cheap (§13.4). */
const MAX_WINDOW_DAYS = 92
const EXPORT_CAP = 50_000
const ROW_CHANGE_CAP = 10
/** The largest `IN` list one read sends; a page never reaches it, the file's 50 000 rows may. */
const READ_CHUNK = 5_000

const invalidWindow = (message: string) =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.VALIDATION_FAILED, message)

const STAFF_NAME_SELECT = {
  activatedAt: true,
  userAccount: { select: { firstName: true, lastName: true } },
} satisfies Prisma.StaffMemberSelect

type StaffNameRow = Prisma.StaffMemberGetPayload<{ select: typeof STAFF_NAME_SELECT }>

/** First name and last initial, null until activated or once anchored, as the desk names staff (ADR-0023, design §2.2). */
function shortStaffName(staff: StaffNameRow): string | null {
  if (!staff.activatedAt) return null
  const { firstName, lastName } = staff.userAccount
  const name = [firstName, lastName ? `${lastName.charAt(0)}.` : null].filter((part) => part).join(' ')
  return name === '' ? null : name
}

/** The whole name, for the one place two short names must be told apart. */
function fullStaffName({ userAccount: { firstName, lastName } }: StaffNameRow): string {
  return [firstName, lastName].filter((part) => part).join(' ')
}

const SELF_PERSON = {
  where: { relation: PersonRelation.self },
  select: { firstName: true, lastName: true },
  take: 1,
} satisfies Prisma.CustomerProfile$peopleArgs

const PROFILE_SELECT = { id: true, customerNumber: true, people: SELF_PERSON } satisfies Prisma.CustomerProfileSelect

function toLogCustomer(profile: Prisma.CustomerProfileGetPayload<{ select: typeof PROFILE_SELECT }>): LogCustomer {
  const self = profile.people[0]
  return {
    id: profile.id,
    name: self ? `${self.firstName} ${self.lastName}` : null,
    customerNumber: profile.customerNumber,
  }
}

/** `ids` read in pieces of `READ_CHUNK`, in one list. */
async function inChunks<T>(ids: readonly string[], read: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const rows: T[] = []
  for (let start = 0; start < ids.length; start += READ_CHUNK)
    rows.push(...(await read(ids.slice(start, start + READ_CHUNK))))
  return rows
}

const distinct = (values: readonly (string | null)[]): string[] => [
  ...new Set(values.filter((value): value is string => value !== null)),
]

/** Names per labelled entity (design §4's budget: one read per entity type on the page). */
const LABEL_READS: Record<
  LabelledEntity,
  (tx: TenantTx, ids: string[]) => Promise<{ id: string; label: string | null }[]>
> = {
  PriceList: async (tx, ids) => {
    const rows = await tx.priceList.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, activity: { select: { name: true } } },
    })
    return rows.map((row) => ({ id: row.id, label: `${row.activity.name} · ${row.name}` }))
  },
  Activity: (tx, ids) =>
    namesOf(tx.activity.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })),
  Resource: (tx, ids) =>
    namesOf(tx.resource.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })),
  AddOn: (tx, ids) => namesOf(tx.addOn.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })),
  CustomerGroup: (tx, ids) =>
    namesOf(tx.customerGroup.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })),
  BenefitProvider: (tx, ids) =>
    namesOf(tx.benefitProvider.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })),
  StaffMember: async (tx, ids) => {
    const rows = await tx.staffMember.findMany({
      where: { id: { in: ids } },
      select: { id: true, ...STAFF_NAME_SELECT },
    })
    return rows.map((row) => ({ id: row.id, label: shortStaffName(row) }))
  },
}

async function namesOf(read: Promise<{ id: string; name: string }[]>): Promise<{ id: string; label: string }[]> {
  return (await read).map((row) => ({ id: row.id, label: row.name }))
}

/**
 * ADM-5 (design §2.2, §5.1): the log's read. Names are resolved when read, never stored (ADR-0063): a merged customer
 * reads as the survivor, a renamed sport under its current name. Writes nothing but the export's one entry.
 */
@Injectable()
export class AuditLogService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly centres: CentreContextStore,
    private readonly repository: AuditLogRepository,
    private readonly mapper: AuditLogMapper,
    private readonly audit: AuditService,
  ) {}

  /** `GET /audit-log`: the mapped page and the total, one snapshot. */
  @Transactional()
  async getAll(query: AuditLogQueryDto): Promise<{ data: AuditLogRowDto[]; total: number }> {
    const tx = this.txHost.tx
    const { filter } = await this.resolve(tx, query)
    const { rows, total } = await this.repository.page(tx, filter, {
      limit: query.pageSize,
      offset: query.pageNumber * query.pageSize,
    })
    const extra = await this.extraOf(tx, rows)
    return { data: rows.map((row) => this.mapper.toRow(row, extra, ROW_CHANGE_CAP)), total }
  }

  /**
   * `GET /audit-log/actors`: everyone who can have acted here, deactivated and anchored too (design §14.1 call 6), sorted
   * by name with the nameless last. A member who never activated has done nothing and has no name to show (ADR-0023).
   * Two members with one short name read in full, so the dropdown can tell them apart; everyone else stays short.
   */
  @Transactional()
  async getActors(): Promise<AuditLogActorDto[]> {
    const members = await this.txHost.tx.staffMember.findMany({
      where: { activatedAt: { not: null } },
      select: { userAccountId: true, deactivatedAt: true, ...STAFF_NAME_SELECT },
    })
    const shortNames = members.map(shortStaffName)
    const collides = (name: string | null) => shortNames.filter((other) => other === name).length > 1
    return members
      .map((member) => {
        const short = shortStaffName(member)
        return {
          accountId: member.userAccountId,
          name: short !== null && collides(short) ? fullStaffName(member) : short,
          deactivated: member.deactivatedAt !== null,
        }
      })
      .sort(
        (a, b) =>
          Number(a.name === null) - Number(b.name === null) ||
          (a.name ?? '').localeCompare(b.name ?? '', 'cs') ||
          a.accountId.localeCompare(b.accountId),
      )
  }

  /**
   * `POST /audit-log/export` (design §2.2): the newest `EXPORT_CAP` rows of the filter as a technical file with no customer
   * names, and its one `AuditLogExport` entry in the same transaction.
   */
  @Transactional()
  async export(dto: AuditLogFilterDto): Promise<StreamableFile> {
    const tx = this.txHost.tx
    const centre = this.centre()
    const { filter, from, to } = await this.resolve(tx, dto)
    const rows = await this.repository.all(tx, filter, EXPORT_CAP)
    const extra = await this.extraOf(tx, rows)
    const file = toAuditCsv(
      rows.map((row) =>
        this.mapper.toCsvRow(this.mapper.toRow(row, extra, Number.MAX_SAFE_INTEGER), extra, centre.timezone),
      ),
    )
    await this.audit.record(tx, {
      entityType: 'AuditLogExport',
      entityId: centre.id,
      oldValues: null,
      newValues: { from, to, category: dto.category ?? null, rowCount: rows.length },
    })
    return new StreamableFile(Buffer.from(file, 'utf8'), {
      type: CSV_TYPE,
      disposition: `attachment; filename="audit-log-${from}-${to}.csv"`,
    })
  }

  /** The window in the centre's days as UTC instants, and the profile with everything merged into it (§13.1, §13.2). */
  private async resolve(
    tx: TenantTx,
    dto: AuditLogFilterDto,
  ): Promise<{ filter: ResolvedFilter; from: LocalDate; to: LocalDate }> {
    const { timezone } = this.centre()
    const to = dto.to ?? todayIn(timezone)
    const from = dto.from ?? addDays(to, 1 - DEFAULT_WINDOW_DAYS)
    if (from > to) throw invalidWindow('from must not be after to.')
    if (daysBetween(from, to) >= MAX_WINDOW_DAYS)
      throw invalidWindow(`The window must be at most ${String(MAX_WINDOW_DAYS)} days.`)
    return {
      from,
      to,
      filter: {
        from: instantAt(from, 0, timezone),
        to: instantAt(addDays(to, 1), 0, timezone),
        category: dto.category ?? null,
        actorAccountId: dto.actorAccountId ?? null,
        profileIds: dto.customerId === undefined ? null : await this.profileIdsOf(tx, dto.customerId),
      },
    }
  }

  /** RLS hides another centre's profile: 404 through P2025. A merged duplicate's id finds the same history as its survivor. */
  private async profileIdsOf(tx: TenantTx, customerId: string): Promise<string[]> {
    const profile = await tx.customerProfile.findUniqueOrThrow({
      where: { id: customerId },
      select: { mergedIntoId: true },
    })
    const survivor = profile.mergedIntoId ?? customerId
    return [survivor, ...(await mergedProfileIds(tx, survivor))]
  }

  /** The fixed reads of a page (design §4, §13.5): one per kind of thing named on it, never one per row. */
  private async extraOf(tx: TenantTx, rows: readonly RawLogRow[]): Promise<AuditLogExtra> {
    const bookings = await this.bookingsOf(tx, rows)
    const moves = await this.movesOf(tx, rows, bookings)
    const customerIds = distinct([
      ...rows.map(storedCustomerId),
      ...[...bookings.values()].map((booking) => booking.customerId),
    ])
    return {
      actors: await this.actorsOf(tx, rows),
      customers: await this.customersOf(tx, customerIds),
      bookings,
      moves,
      labels: await this.labelsOf(tx, rows, moves),
      pendingStaff: await this.pendingStaffOf(tx, rows),
    }
  }

  /** An erased account is not pending, whenever it was invited: it reads as gone, like the staff screen says. */
  private async pendingStaffOf(tx: TenantTx, rows: readonly RawLogRow[]): Promise<Set<string>> {
    const ids = distinct(
      rows.map((row) => (row.source === 'audit' && row.kind === 'StaffMember' ? row.object_id : null)),
    )
    const members = await inChunks(ids, (chunk) =>
      tx.staffMember.findMany({
        where: { id: { in: chunk }, activatedAt: null, userAccount: { erasureRequestedAt: null } },
        select: { id: true },
      }),
    )
    return new Set(members.map((member) => member.id))
  }

  private async actorsOf(tx: TenantTx, rows: readonly RawLogRow[]): Promise<Map<string, string | null>> {
    if (rows.length === 0) return new Map()
    const members = await tx.staffMember.findMany({ select: { userAccountId: true, ...STAFF_NAME_SELECT } })
    return new Map(members.map((member) => [member.userAccountId, shortStaffName(member)]))
  }

  private async bookingsOf(tx: TenantTx, rows: readonly RawLogRow[]): Promise<Map<string, LogBooking>> {
    const { timezone } = this.centre()
    const ids = distinct(rows.map((row) => (row.source === 'event' ? row.object_id : null)))
    const bookings = await inChunks(ids, (chunk) =>
      tx.booking.findMany({
        where: { id: { in: chunk } },
        select: { id: true, bookerProfileId: true, resourceId: true, activityId: true, startsAt: true },
      }),
    )
    return new Map(
      bookings.map((booking) => [
        booking.id,
        {
          customerId: booking.bookerProfileId,
          resourceId: booking.resourceId,
          activityId: booking.activityId,
          startsAt: booking.startsAt,
          date: localPartsOf(booking.startsAt, timezone).date,
        },
      ]),
    )
  }

  /** A `moved` event stores where it came from: where it went is the next move's start, else the booking as it stands. */
  private async movesOf(
    tx: TenantTx,
    rows: readonly RawLogRow[],
    bookings: ReadonlyMap<string, LogBooking>,
  ): Promise<Map<string, MoveTarget>> {
    const ids = distinct(rows.map((row) => (row.source === 'event' && row.kind === 'moved' ? row.object_id : null)))
    const events = await inChunks(ids, (chunk) =>
      tx.bookingEvent.findMany({
        where: { bookingId: { in: chunk }, kind: BookingEventKind.moved },
        select: { id: true, bookingId: true, details: true },
        orderBy: [{ bookingId: 'asc' }, { id: 'desc' }],
      }),
    )
    const targets = new Map<string, MoveTarget>()
    const next = new Map<string, MoveTarget>()
    for (const event of events) {
      const booking = bookings.get(event.bookingId)
      const target = next.get(event.bookingId) ?? booking
      if (target)
        targets.set(`event:${event.id.toString()}`, { resourceId: target.resourceId, startsAt: target.startsAt })
      const details = event.details as Record<string, unknown> | null
      if (typeof details?.fromResourceId === 'string' && typeof details.fromStartsAt === 'string')
        next.set(event.bookingId, { resourceId: details.fromResourceId, startsAt: new Date(details.fromStartsAt) })
    }
    return targets
  }

  /** Each stored id reads as its live survivor, so a row of a merged duplicate names who the customer is now. */
  private async customersOf(tx: TenantTx, ids: readonly string[]): Promise<Map<string, LogCustomer>> {
    const profiles = await inChunks(ids, (chunk) =>
      tx.customerProfile.findMany({
        where: { id: { in: chunk } },
        select: { ...PROFILE_SELECT, mergedInto: { select: PROFILE_SELECT } },
      }),
    )
    return new Map(profiles.map((profile) => [profile.id, toLogCustomer(profile.mergedInto ?? profile)]))
  }

  private async labelsOf(
    tx: TenantTx,
    rows: readonly RawLogRow[],
    moves: ReadonlyMap<string, MoveTarget>,
  ): Promise<Map<string, string>> {
    const wanted = new Map<LabelledEntity, Set<string>>()
    const want = (entity: LabelledEntity, id: string) => {
      wanted.set(entity, (wanted.get(entity) ?? new Set()).add(id))
    }
    for (const row of rows) {
      if (row.source === 'audit' && row.kind in LABELLED_OBJECTS) want(row.kind as LabelledEntity, row.object_id)
      if (row.source === 'audit' && row.kind === 'CustomerExport') {
        const group = exportGroupId(row)
        if (group !== null) want('CustomerGroup', group)
      }
      if (row.source === 'event' && row.kind === 'moved') {
        const from = (row.new_values as Record<string, unknown> | null)?.fromResourceId
        if (typeof from === 'string') want('Resource', from)
      }
    }
    for (const target of moves.values()) want('Resource', target.resourceId)
    const labels = new Map<string, string>()
    for (const [entity, ids] of wanted) {
      const read = await inChunks([...ids], (chunk) => LABEL_READS[entity](tx, chunk))
      for (const { id, label } of read) if (label !== null) labels.set(labelKey(entity, id), label)
    }
    return labels
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('The audit log needs a resolved centre.')
    return centre
  }
}
