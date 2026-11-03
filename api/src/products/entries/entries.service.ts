import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import {
  CheckInMethod,
  DataAccessKind,
  GroupJoinRule,
  GroupValidityKind,
  PersonRelation,
  Prisma,
} from '../../../generated/prisma'
import { PersonalDataAccessService } from '../../audit/personal-data-access.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffAccess } from '../../auth/authorization/staff-access.reader'
import { documentFindings } from '../../booking/check-in/reason-rules'
import { addDays, fromLocalDate, LocalDate, todayIn, toLocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { mergedProfileIds } from '../../customer/merged-profiles'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { PassDeskService } from '../holdings/pass-desk.service'
import {
  holdingVoid,
  LockedAllowance,
  LockedPass,
  passNotApplicable,
  PassUsesService,
  remainingOf,
  usedThroughBooking,
} from '../passes/pass-uses.service'
import { EntryArriveDto, EntryNoteDto, EntryTakeDto, EntryViewDto, TodayEntriesDto } from './entries.dto'
import { EntryNoteKindEnum, EntryOutcomeEnum, EntryUndoRefusalEnum, EntryViaEnum } from './entries.enum'
import { EntriesMapper, ENTRY_ROW_SELECT, EntryRow, EntrySubject, EntryViewExtra } from './entries.mapper'
import { EntryHoldings, entryOptionsOf, EntryPass, latestEndedPass } from './entry-options'

/** Today's list at the desk (design §6.4). */
const TODAY_MAX = 100
/** As far back as a document finding can look: `documentFindings` decides exactly. */
const DOCUMENT_LOOKBACK_DAYS = 366

/** An attendance that is an entry: no booking, taken from something. An imported visit is neither. */
const IS_ENTRY = {
  bookingId: null,
  OR: [{ passUseId: { not: null } }, { membershipId: { not: null } }],
} satisfies Prisma.AttendanceWhereInput

const notFound = (message: string) => new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, message)

const notUndoable = (reason: EntryUndoRefusalEnum) =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.ENTRY_NOT_UNDOABLE,
    reason === EntryUndoRefusalEnum.DAY_OVER
      ? 'An entry can be undone only on its own day.'
      : 'This entry has already been undone.',
    [reason],
  )

/** Decision 14: a second entry today is asked for, never slipped in by two desks that each saw none. */
const alreadyToday = (lastEntryAt: Date) =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CONFLICT, 'This customer already has an entry today.', [
    lastEntryAt.toISOString(),
  ])

/**
 * Entry with no booking at the desk (centre modules design §6; CHK-5, XC-25): a scan that has one thing to take takes it,
 * anything else writes nothing and asks. Every writer holds `entry:<profile>` for its transaction, so two desks can't both
 * see "no entry yet" and write, and takes the profile's shared lock once: a merge waits for it or wins before it.
 */
@Injectable()
export class EntriesService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly profiles: CustomerProfileLock,
    private readonly ledger: LedgerService,
    private readonly uses: PassUsesService,
    private readonly passDesk: PassDeskService,
    private readonly dataAccess: PersonalDataAccessService,
    private readonly mapper: EntriesMapper,
  ) {}

  /** `POST /reception/entries/arrive`: one snapshot, logged as a view in the same transaction (design §6.2). */
  @Transactional()
  async arrive(body: EntryArriveDto): Promise<EntryViewDto> {
    const tx = this.txHost.tx
    const replayed = await this.replayOf(tx, body.clientRequestId)
    if (replayed !== null) return replayed
    const scanned = body.qr !== undefined
    const profileId = await this.survivorOf(tx, scanned ? { entryToken: body.qr } : { id: body.customerProfileId })
    const now = new Date()
    const today = this.today(now)
    const subject = await this.begin(tx, profileId)
    await this.dataAccess.recordView(tx, subject.profileId, DataAccessKind.entry_view)
    const holdings = await this.holdingsOf(tx, subject, now)
    const options = entryOptionsOf(holdings, today, this.centres.modules())
    const notes = await this.notesOf(tx, subject, today, now)
    const last = await this.lastEntryToday(tx, subject, today)
    const answer = (outcome: EntryOutcomeEnum, extra: Partial<EntryViewExtra> = {}) =>
      this.mapper.mapEntryViewToDto(outcome, subject, options, notes, { today, ...extra })
    if (last !== null) return answer(EntryOutcomeEnum.ALREADY_TODAY, { lastEntryAt: last })
    if (options.length === 0)
      return answer(EntryOutcomeEnum.NOTHING, { ended: latestEndedPass(holdings.passes, today) })
    const [only] = options
    if (!scanned || options.length > 1 || only === undefined || subject.blocked) return answer(EntryOutcomeEnum.CHOOSE)
    const request = { via: EntryViaEnum.SCAN, clientRequestId: body.clientRequestId, now }
    const entryId =
      only.membershipId !== null
        ? await this.takeMembership(tx, subject, only.membershipId, request)
        : await this.takePass(tx, subject, only.passId, only.allowanceId, request)
    return this.viewOfEntry(tx, subject, entryId, EntryOutcomeEnum.ENTERED, now)
  }

  /** `POST /reception/entries`: what the desk chose, read again under its lock (design §6.2). */
  @Transactional()
  async take(body: EntryTakeDto): Promise<EntryViewDto> {
    const tx = this.txHost.tx
    const replayed = await this.replayOf(tx, body.clientRequestId)
    if (replayed !== null) return replayed
    const subject = await this.begin(tx, await this.survivorOf(tx, { id: body.customerProfileId }))
    await this.dataAccess.recordView(tx, subject.profileId, DataAccessKind.entry_view)
    const now = new Date()
    if (body.allowSecond !== true) {
      const last = await this.lastEntryToday(tx, subject, this.today(now))
      if (last !== null) throw alreadyToday(last)
    }
    const request = { via: body.via, clientRequestId: body.clientRequestId, now }
    const entryId =
      body.membershipId !== undefined
        ? await this.takeMembership(tx, subject, body.membershipId, request)
        : await this.takePass(tx, subject, body.passId ?? '', body.allowanceId ?? '', request)
    return this.viewOfEntry(tx, subject, entryId, EntryOutcomeEnum.ENTERED, now)
  }

  /**
   * `POST /reception/entries/:entryId/undo`: until the end of the entry's centre-local day, once (design §6.3). A voided
   * pass stays as it is: the void has given back what its unplayed uses were worth.
   */
  @Transactional()
  async undo(entryId: string): Promise<EntryViewDto> {
    const tx = this.txHost.tx
    const now = new Date()
    const { person } = await tx.attendance.findFirstOrThrow({
      where: { id: entryId, deletedAt: Prisma.skip, ...IS_ENTRY },
      select: { person: { select: { customerProfileId: true, profile: { select: { mergedIntoId: true } } } } },
    })
    const subject = await this.begin(tx, person.profile.mergedIntoId ?? person.customerProfileId)
    const entry = await tx.attendance.findFirstOrThrow({
      where: { id: entryId, deletedAt: Prisma.skip },
      select: {
        day: true,
        checkedInAt: true,
        deletedAt: true,
        passUse: { select: { allowance: { select: { id: true, passId: true } } } },
      },
    })
    if (entry.deletedAt !== null) throw notUndoable(EntryUndoRefusalEnum.UNDONE)
    if (toLocalDate(entry.day) !== this.today(now)) throw notUndoable(EntryUndoRefusalEnum.DAY_OVER)
    if (entry.passUse !== null) {
      const { id, passId } = entry.passUse.allowance
      const { pass, allowance } = await this.lockedAllowance(tx, passId, id)
      await this.passDesk.undoDrawCore(tx, pass, allowance, entry.checkedInAt, `entry-undo:${entryId}`, now)
    }
    // `softDelete` writes only `deletedAt`; who undid it stays on the row (ERD Choice 68).
    await tx.attendance.update({ where: { id: entryId }, data: { updatedBy: this.staff().userAccountId } })
    await tx.attendance.softDelete({ id: entryId, deletedAt: null })
    return this.viewOfEntry(tx, subject, entryId, EntryOutcomeEnum.UNDONE, now)
  }

  /** `GET /reception/entries`: names only, as the arrivals list shows them, so not a logged view (design §6.4). */
  @Transactional()
  async getToday(): Promise<TodayEntriesDto> {
    const tx = this.txHost.tx
    const today = this.today(new Date())
    const where = { ...IS_ENTRY, day: fromLocalDate(today) } satisfies Prisma.AttendanceWhereInput
    const rows = await tx.attendance.findMany({
      where,
      select: ENTRY_ROW_SELECT,
      orderBy: [{ checkedInAt: 'desc' }, { id: 'desc' }],
      take: TODAY_MAX,
    })
    return {
      date: today,
      entries: rows.map((row) => this.mapper.mapEntryRowToDto(row, today)),
      total: await tx.attendance.count({ where }),
    }
  }

  /**
   * The entry a request id already wrote, as it stands (a double tap, a retry). The id is locked first, because a first
   * entry leaves the second tap nothing else to wait on.
   */
  private async replayOf(tx: TenantTx, clientRequestId: string): Promise<EntryViewDto | null> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`entry-write:${clientRequestId}`}, 0))`
    const row = await tx.attendance.findFirst({
      where: { clientRequestId, deletedAt: Prisma.skip },
      select: ENTRY_ROW_SELECT,
    })
    if (row === null) return null
    const subject = await this.subjectOf(tx, row.person.profile.mergedIntoId ?? row.person.customerProfileId)
    const outcome = row.deletedAt === null ? EntryOutcomeEnum.ENTERED : EntryOutcomeEnum.UNDONE
    return this.viewOfRow(tx, subject, row, outcome, new Date())
  }

  /**
   * The customer a code or an id means now: a merged profile is its survivor. Unknown, foreign and anonymised are the
   * same 404 (P2025 through the global filter, XC-3).
   */
  private async survivorOf(tx: TenantTx, where: Prisma.CustomerProfileWhereInput): Promise<string> {
    const { id, mergedIntoId } = await tx.customerProfile.findFirstOrThrow({
      where: { ...where, anonymisedAt: null, deletedAt: null },
      select: { id: true, mergedIntoId: true },
    })
    return mergedIntoId ?? id
  }

  /** The entry lock, then the one shared profile lock of this transaction (`CustomerProfileLock`), then who it is. */
  private async begin(tx: TenantTx, profileId: string): Promise<EntrySubject> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`entry:${profileId}`}, 0))`
    await this.profiles.share(tx, profileId)
    return this.subjectOf(tx, profileId)
  }

  private async subjectOf(tx: TenantTx, profileId: string): Promise<EntrySubject> {
    const { blockedAt } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { blockedAt: true },
    })
    const self = await tx.person.findFirstOrThrow({
      where: { customerProfileId: profileId, relation: PersonRelation.self },
      select: { id: true, firstName: true, lastName: true },
    })
    return {
      profileId,
      profileIds: [profileId, ...(await mergedProfileIds(tx, profileId))],
      personId: self.id,
      firstName: self.firstName,
      lastName: self.lastName,
      blocked: blockedAt !== null,
    }
  }

  private async takePass(
    tx: TenantTx,
    subject: EntrySubject,
    passId: string,
    allowanceId: string,
    request: EntryRequest,
  ): Promise<string> {
    const { pass, allowance } = await this.lockedAllowance(tx, passId, allowanceId)
    if (!subject.profileIds.includes(pass.holderProfileId)) throw notFound('This customer has no such pass.')
    // Decision 16: while Rezervace is on, a bookable service goes through a booking. A membership's free hours never do this.
    if (pass.membershipId !== null || usedThroughBooking(allowance.activity, this.centres.modules().reservations))
      throw passNotApplicable('This pass has no service that can be entered without a booking.')
    const passUseId = await this.passDesk.drawCore(tx, pass, allowance, 1, request.clientRequestId, request.now)
    return this.writeEntry(tx, subject, { activityId: allowance.activityId, passUseId }, request)
  }

  private async takeMembership(
    tx: TenantTx,
    subject: EntrySubject,
    membershipId: string,
    request: EntryRequest,
  ): Promise<string> {
    const membership = await tx.membership.findFirst({
      where: { id: membershipId, customerProfileId: { in: subject.profileIds } },
      select: { startsOn: true, endsOn: true, voidedAt: true },
    })
    if (membership === null) throw notFound('This customer has no such membership.')
    if (membership.voidedAt !== null) throw holdingVoid()
    const today = this.today(request.now)
    if (today < toLocalDate(membership.startsOn) || toLocalDate(membership.endsOn) < today)
      throw passNotApplicable('This membership is not valid today.')
    return this.writeEntry(tx, subject, { membershipId }, request)
  }

  private async lockedAllowance(
    tx: TenantTx,
    passId: string,
    allowanceId: string,
  ): Promise<{ pass: LockedPass; allowance: LockedAllowance }> {
    const pass = await this.uses.lock(tx, passId)
    if (pass.voidedAt !== null) throw holdingVoid()
    const allowance = pass.allowances.find((row) => row.id === allowanceId)
    if (!allowance) throw notFound('This pass has no such service.')
    return { pass, allowance }
  }

  /** `day` is the centre-local today, so an entry at 23:30 counts on that day whatever the instant says in UTC. */
  private async writeEntry(
    tx: TenantTx,
    subject: EntrySubject,
    source: Pick<Prisma.AttendanceUncheckedCreateInput, 'activityId' | 'passUseId' | 'membershipId'>,
    { via, clientRequestId, now }: EntryRequest,
  ): Promise<string> {
    const staff = this.staff()
    const { id } = await tx.attendance.create({
      data: {
        ...source,
        centreId: this.centre().id,
        personId: subject.personId,
        day: fromLocalDate(this.today(now)),
        method: via === EntryViaEnum.SCAN ? CheckInMethod.desk_scan : CheckInMethod.desk_manual,
        checkedInAt: now,
        staffId: staff.staffMemberId,
        clientRequestId,
        updatedBy: staff.userAccountId,
      },
      select: { id: true },
    })
    return id
  }

  private async viewOfEntry(
    tx: TenantTx,
    subject: EntrySubject,
    entryId: string,
    outcome: EntryOutcomeEnum,
    now: Date,
  ): Promise<EntryViewDto> {
    const row = await tx.attendance.findFirstOrThrow({
      where: { id: entryId, deletedAt: Prisma.skip },
      select: ENTRY_ROW_SELECT,
    })
    return this.viewOfRow(tx, subject, row, outcome, now)
  }

  private async viewOfRow(
    tx: TenantTx,
    subject: EntrySubject,
    entry: EntryRow,
    outcome: EntryOutcomeEnum,
    now: Date,
  ): Promise<EntryViewDto> {
    const today = this.today(now)
    const holdings = await this.holdingsOf(tx, subject, now)
    const options = entryOptionsOf(holdings, today, this.centres.modules())
    const notes = await this.notesOf(tx, subject, today, now)
    return this.mapper.mapEntryViewToDto(outcome, subject, options, notes, { today, entry })
  }

  private async lastEntryToday(tx: TenantTx, subject: EntrySubject, today: LocalDate): Promise<Date | null> {
    const row = await tx.attendance.findFirst({
      where: { ...IS_ENTRY, day: fromLocalDate(today), person: { customerProfileId: { in: subject.profileIds } } },
      orderBy: [{ checkedInAt: 'desc' }, { id: 'desc' }],
      select: { checkedInAt: true },
    })
    return row?.checkedInAt ?? null
  }

  /** The customer's holdings as `entry-options` reads them, one read of what live gateway payments reserve over all. */
  private async holdingsOf(tx: TenantTx, subject: EntrySubject, now: Date): Promise<EntryHoldings> {
    const memberships = await tx.membership.findMany({
      where: { customerProfileId: { in: subject.profileIds } },
      select: { id: true, startsOn: true, endsOn: true, voidedAt: true, product: { select: { name: true } } },
    })
    const passes = await tx.pass.findMany({
      // A membership's own free hours are court time, and its member enters on the membership: never a second option.
      where: { holderProfileId: { in: subject.profileIds }, membershipId: null },
      select: {
        id: true,
        validFrom: true,
        validUntil: true,
        voidedAt: true,
        product: { select: { name: true } },
        allowances: {
          select: {
            id: true,
            usesGranted: true,
            activity: { select: { name: true, bookable: true, archivedAt: true } },
            uses: { select: { delta: true } },
          },
        },
      },
    })
    const reserved = await this.ledger.reservedUsesOf(
      tx,
      passes.flatMap((pass) => pass.allowances.map((allowance) => allowance.id)),
      now,
    )
    return {
      memberships: memberships.map((membership) => ({
        id: membership.id,
        name: membership.product.name,
        startsOn: toLocalDate(membership.startsOn),
        endsOn: toLocalDate(membership.endsOn),
        voided: membership.voidedAt !== null,
      })),
      passes: passes.map((pass): EntryPass => ({
        id: pass.id,
        name: pass.product.name,
        validFrom: toLocalDate(pass.validFrom),
        validUntil: pass.validUntil === null ? null : toLocalDate(pass.validUntil),
        voided: pass.voidedAt !== null,
        allowances: pass.allowances.map((allowance) => ({
          id: allowance.id,
          activityName: allowance.activity.name,
          bookable: usedThroughBooking(allowance.activity, this.centres.modules().reservations),
          available: Math.max(0, remainingOf(allowance) - (reserved.get(allowance.id) ?? 0)),
          granted: allowance.usesGranted,
        })),
      })),
    }
  }

  /** The document findings as notes that never block (decision 15): the rule is check-in's, the read the customer's. */
  private async notesOf(tx: TenantTx, subject: EntrySubject, today: LocalDate, now: Date): Promise<EntryNoteDto[]> {
    if (!this.centres.modules().studentStatus) return []
    const rows = await tx.customerGroupMembership.findMany({
      where: {
        customerProfileId: { in: subject.profileIds },
        deletedAt: null,
        group: {
          joinRule: GroupJoinRule.desk_verified,
          validityKind: GroupValidityKind.document,
          archivedAt: null,
          deletedAt: null,
        },
        AND: [
          {
            OR: [{ validUntil: null }, { validUntil: { gte: fromLocalDate(addDays(today, -DOCUMENT_LOOKBACK_DAYS)) } }],
          },
          { OR: [{ revokedAt: null }, { revokedAt: { gt: now } }] },
        ],
      },
      select: {
        id: true,
        groupId: true,
        source: true,
        membershipId: true,
        validFrom: true,
        validUntil: true,
        group: { select: { name: true } },
      },
      orderBy: [{ group: { sortOrder: 'asc' } }, { id: 'asc' }],
    })
    const { confirmations, reasons } = documentFindings(
      rows.map((row) => ({
        id: row.id,
        groupId: row.groupId,
        groupName: row.group.name,
        source: row.source,
        membershipId: row.membershipId,
        validFrom: toLocalDate(row.validFrom),
        validUntil: row.validUntil === null ? null : toLocalDate(row.validUntil),
      })),
      today,
    )
    return [
      ...confirmations.map((found) => ({
        kind: EntryNoteKindEnum.DOCUMENT_VALID,
        groupName: found.groupName,
        date: found.validUntil,
      })),
      ...reasons.map((found) => ({
        kind:
          found.kind === 'document_expired'
            ? EntryNoteKindEnum.DOCUMENT_EXPIRED
            : EntryNoteKindEnum.DOCUMENT_UNVERIFIED,
        groupName: found.groupName ?? '',
        date: found.date,
      })),
    ]
  }

  private today(now: Date): LocalDate {
    return todayIn(this.centre().timezone, now)
  }

  private staff(): StaffAccess {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('An entry at the desk needs a staff actor (Access.staff).')
    return staff
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('An entry at the desk needs a resolved centre.')
    return centre
  }
}

/** The part of a write that is the same whatever an entry is taken from. */
interface EntryRequest {
  via: EntryViaEnum
  clientRequestId: string
  now: Date
}
