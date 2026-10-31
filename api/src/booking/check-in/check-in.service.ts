import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, BookingEventKind, BookingStatus, CheckInMethod, Prisma } from '../../../generated/prisma'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffAccess } from '../../auth/authorization/staff-access.reader'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { uniqueViolationFields } from '../../common/exceptions/unique-violation'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { bookingChanged, bookingChangedNow } from '../desk/booking-version'
import { accountIdOf, attendanceRows, CheckInActor } from './attendance'
import { CheckInDto, CheckInViewDto, UndoCheckInDto } from './check-in.dto'
import { CheckInViaEnum } from './check-in.enum'
import { activeCheckInMode, CheckInLookupService } from './check-in-lookup.service'
import { CheckInFindings } from './check-in-reasons.port'
import { CHECK_IN_SUBJECT_SELECT, CheckInReasonsService, checkInSubjectOf } from './check-in-reasons.service'
import { CheckInModeValue, checkInState, UndoRefusal, undoState } from './check-in-rules'

/** What a check-in decides on and writes over. */
export const CHECK_IN_ROW_SELECT = {
  ...CHECK_IN_SUBJECT_SELECT,
  centreId: true,
  version: true,
  status: true,
  holdExpiresAt: true,
  origin: true,
} satisfies Prisma.BookingSelect

type CheckInRow = Prisma.BookingGetPayload<{ select: typeof CHECK_IN_ROW_SELECT }>

/** 409 `CHECK_IN_NOT_ALLOWED`: the refusal of `check-in-rules` (its `opensAt` next), or the kiosk's `ended`. */
export const checkInNotAllowed = (details: string[]) =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.CHECK_IN_NOT_ALLOWED,
    'This booking cannot be checked in now.',
    details,
  )

const undoRefused = (reason: UndoRefusal) =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.CHECK_IN_UNDO_NOT_ALLOWED,
    reason === 'day_over'
      ? 'A check-in can be undone only on the day of the booking.'
      : 'This booking is not checked in.',
    [reason],
  )

/**
 * Check-in and its undo at the desk (check-in design §2.3, §2.6, §5.3; CHK-2, CHK-3, BKG-10, XC-25). Reasons never block
 * a desk check-in: they are recorded in the event and stay on the result. A check-in holds no lock on the booking; every
 * write is version-checked, so the loser of a race is 409, never the global 404. The answer is the fresh view, not a
 * logged one: the lookup that opened it was.
 */
@Injectable()
export class CheckInService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly reasons: CheckInReasonsService,
    private readonly profileLock: CustomerProfileLock,
    private readonly lookups: CheckInLookupService,
  ) {}

  /**
   * `POST /reception/bookings/:bookingId/check-in`: the booking and the ticked courts of its order at the same start, all
   * or nothing. A version other than the one shown is `BOOKING_CHANGED` before the rules, so a second tap on a result
   * that has just been checked in reloads it rather than refusing it (§6).
   */
  @Transactional()
  async checkIn(bookingId: string, body: CheckInDto): Promise<CheckInViewDto> {
    const tx = this.txHost.tx
    const now = new Date()
    const staff = this.staff()
    const mode = await activeCheckInMode(tx)
    const timezone = this.timezone()
    const row = await tx.booking.findFirstOrThrow({
      where: { id: bookingId, deletedAt: null },
      select: CHECK_IN_ROW_SELECT,
    })
    const rows = [row]
    for (const sibling of body.siblings) {
      // Foreign, outside the order or at another start: the same 404 (P2025, XC-3).
      const found = await tx.booking.findFirstOrThrow({
        where: { id: sibling.bookingId, orderId: row.orderId, startsAt: row.startsAt, deletedAt: null },
        select: CHECK_IN_ROW_SELECT,
      })
      if (found.id === row.id)
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCodeEnum.VALIDATION_FAILED,
          'The siblings must not name the booking itself.',
        )
      rows.push(found)
    }
    const expected = [body.expectedVersion, ...body.siblings.map((sibling) => sibling.expectedVersion)]
    rows.forEach((checked, i) => {
      if (checked.version !== expected[i]) throw bookingChanged(checked.version)
    })
    for (const checked of rows) this.assertAllowed(checked, mode, now)
    const findings = await this.reasons.evaluate(
      tx,
      rows.map((checked) => checkInSubjectOf(checked, timezone)),
      now,
    )
    const method = body.via === CheckInViaEnum.QR ? CheckInMethod.desk_scan : CheckInMethod.desk_manual
    await this.checkInCore(
      tx,
      rows,
      findings,
      { method, staffId: staff.staffMemberId, accountId: staff.userAccountId },
      now,
    )
    return this.lookups.view(tx, { id: row.id }, body.via, mode, now)
  }

  /**
   * The one write path of the desk and the kiosk (§5.5): the given bookings of one order, which share a booker, become
   * `checked_in`, each with its attendance and its event. The shared profile lock comes before the participants are
   * read, so attendance never lands on a person being merged away. An anonymised booker does not refuse (customer-data-gdpr
   * design §2.2): a benefit booking left unresolved must still reach the provider's statement. The caller checked the
   * rules and evaluated `findings`.
   */
  async checkInCore(
    tx: TenantTx,
    rows: readonly CheckInRow[],
    findings: ReadonlyMap<string, CheckInFindings>,
    actor: CheckInActor,
    now: Date,
  ): Promise<void> {
    const [first] = rows
    if (first === undefined) return
    const timezone = this.timezone()
    await this.profileLock.share(tx, first.bookerProfileId, { allowAnonymised: true })
    const participants = await tx.bookingParticipant.findMany({
      where: { bookingId: { in: rows.map((row) => row.id) } },
      select: { bookingId: true, personId: true },
      orderBy: { id: 'asc' },
    })
    const accountId = accountIdOf(actor)
    // One lock order for every caller: a desk and a kiosk taking one order's courts the other way round cannot deadlock.
    for (const row of [...rows].sort((a, b) => a.id.localeCompare(b.id))) {
      const { count } = await tx.booking.updateMany({
        where: { id: row.id, version: row.version, status: row.status },
        data: { status: BookingStatus.checked_in, version: { increment: 1 }, updatedBy: accountId },
      })
      if (count === 0) throw await bookingChangedNow(tx, row.id)
      const personIds = participants.filter((p) => p.bookingId === row.id).map((p) => p.personId)
      await this.writeAttendance(tx, row, attendanceRows(row, personIds, actor, timezone, now))
      await tx.bookingEvent.create({
        data: {
          centreId: row.centreId,
          bookingId: row.id,
          kind: BookingEventKind.status_changed,
          fromStatus: row.status,
          toStatus: BookingStatus.checked_in,
          actorKind: accountId === null ? ActorKind.customer : ActorKind.staff,
          actorAccountId: accountId,
          details: {
            method: actor.method,
            reasons: (findings.get(row.id)?.reasons ?? []).map((reason) => reason.kind),
            ...('kioskId' in actor ? { kioskId: actor.kioskId } : {}),
          },
        },
      })
    }
  }

  /**
   * `POST /reception/bookings/:bookingId/check-in/undo`: until the end of the booking's centre-local day. It restores the
   * status the check-in came from and soft-deletes the live attendance; a re-check-in then writes a fresh row. It never
   * reads a person, so it takes no profile lock (§6). A kiosk check-in is undone the same way.
   */
  @Transactional()
  async undo(bookingId: string, body: UndoCheckInDto): Promise<CheckInViewDto> {
    const tx = this.txHost.tx
    const now = new Date()
    const { userAccountId } = this.staff()
    const mode = await activeCheckInMode(tx)
    const row = await tx.booking.findFirstOrThrow({
      where: { id: bookingId, deletedAt: null },
      select: { id: true, centreId: true, version: true, status: true, startsAt: true },
    })
    if (row.version !== body.expectedVersion) throw bookingChanged(row.version)
    const state = undoState(row, this.timezone(), now)
    if (state.reason !== null) throw undoRefused(state.reason)
    const restored = await this.statusBeforeCheckIn(tx, row.id)
    const { count } = await tx.booking.updateMany({
      where: { id: row.id, version: row.version, status: BookingStatus.checked_in },
      data: { status: restored, version: { increment: 1 }, updatedBy: userAccountId },
    })
    if (count === 0) throw await bookingChangedNow(tx, row.id)
    // `softDelete` writes only `deletedAt`; who undid it stays on the row (ERD Choice 68).
    await tx.attendance.updateMany({
      where: { bookingId: row.id, deletedAt: null },
      data: { updatedBy: userAccountId },
    })
    const live = await tx.attendance.findMany({ where: { bookingId: row.id }, select: { id: true } })
    for (const { id } of live) await tx.attendance.softDelete({ id, deletedAt: null })
    await tx.bookingEvent.create({
      data: {
        centreId: row.centreId,
        bookingId: row.id,
        kind: BookingEventKind.status_changed,
        fromStatus: BookingStatus.checked_in,
        toStatus: restored,
        actorKind: ActorKind.staff,
        actorAccountId: userAccountId,
        details: { reason: 'check_in_undone' },
      },
    })
    return this.lookups.view(tx, { id: row.id }, CheckInViaEnum.MANUAL, mode, now)
  }

  /** The `fromStatus` of the latest `→ checked_in` event; a row checked in by no event (imported) cannot be undone. */
  private async statusBeforeCheckIn(tx: TenantTx, bookingId: string): Promise<BookingStatus> {
    const event = await tx.bookingEvent.findFirst({
      where: { bookingId, toStatus: BookingStatus.checked_in },
      select: { fromStatus: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    })
    if (!event?.fromStatus) throw undoRefused('not_checked_in')
    return event.fromStatus
  }

  private assertAllowed(row: CheckInRow, mode: CheckInModeValue, now: Date): void {
    const { reason, opensAt } = checkInState(row, mode, now)
    if (reason === null) return
    throw checkInNotAllowed([reason, ...(opensAt === null ? [] : [opensAt.toISOString()])])
  }

  /**
   * A live row for the person, booking and day (`checkin_attendance_one_live`) means the booking changed under this
   * write. Mapped by the model written (ADR-0042). The failed statement aborts the transaction, so nothing can be read
   * any more; this write holds the row, so the version read is still the current one.
   */
  private async writeAttendance(
    tx: TenantTx,
    row: CheckInRow,
    data: Prisma.AttendanceCreateManyInput[],
  ): Promise<void> {
    try {
      await tx.attendance.createMany({ data })
    } catch (err) {
      if (uniqueViolationFields(err) !== null) throw bookingChanged(row.version)
      throw err
    }
  }

  /** The staff member behind the action: both routes are staff-only (Access.staff). */
  private staff(): StaffAccess {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A desk check-in needs a staff actor (Access.staff).')
    return staff
  }

  private timezone(): string {
    const centre = this.centres.get()
    if (!centre) throw new Error('A check-in route ran without a resolved centre.')
    return centre.timezone
  }
}
