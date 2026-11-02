import { HttpStatus, Injectable } from '@nestjs/common'

import { BookingStatus, CheckInMethod } from '../../../generated/prisma'
import { KioskContextStore } from '../../auth/authorization/kiosk-context.store'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { checkInNotAllowed, CheckInService } from '../check-in/check-in.service'
import { CHECK_IN_MODE_SELECT, modeOf } from '../check-in/check-in-mode'
import { CheckInReasonsService, checkInSubjectOf } from '../check-in/check-in-reasons.service'
import { checkInState } from '../check-in/check-in-rules'
import { SelfCheckInDto, SelfCheckInResultDto } from './self-check-in.dto'
import { SelfCheckInOutcomeEnum } from './self-check-in.enum'
import { SELF_CHECK_IN_ROW_SELECT, SelfCheckInMapper } from './self-check-in.mapper'

/** A kiosk's `lastUsedAt` moves at most this often (check-in design §2.7). */
const LAST_USED_THROTTLE_MS = 60_000
/**
 * A lost race settles on the first re-read (the winner checked it in). Bounded, because a row the status does not explain
 * (a live attendance on an open booking) would lose every time: it ends as 409 `BOOKING_CHANGED`.
 */
const ATTEMPTS_MAX = 3

const isBookingChanged = (err: unknown): boolean =>
  err instanceof AppException && err.code === ErrorCodeEnum.BOOKING_CHANGED

/**
 * `POST /self-check-in` (check-in design §2.7, §5.5; CHK-0): the desk's rules and write path, plus self check-in on, not
 * after the end, and nothing that needs the desk. Each attempt is its own tenant transaction, so a race lost on one court
 * of an order leaves no other court written, and a unique violation (which aborts the transaction) can be re-read too.
 * The kiosk has no actor, so nothing here may reach `ConfigScope.updatedBy()` or `AuditService`, and it logs no
 * personal-data view: it reveals a first name only.
 */
@Injectable()
export class SelfCheckInService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly centres: CentreContextStore,
    private readonly kiosks: KioskContextStore,
    private readonly reasons: CheckInReasonsService,
    private readonly checkIns: CheckInService,
    private readonly mapper: SelfCheckInMapper,
  ) {}

  async checkIn(body: SelfCheckInDto): Promise<SelfCheckInResultDto> {
    const centre = this.centres.get()
    const kiosk = this.kiosks.get()
    if (!centre || !kiosk) throw new Error('Self check-in ran without a centre or a kiosk (Access.kiosk).')
    // Its own step: a refused scan still shows that the tablet is alive.
    await this.tenantDb.run(centre.id, (tx) => this.touchKiosk(tx, kiosk.kioskId, new Date()))
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.tenantDb.run(centre.id, (tx) =>
          this.attempt(tx, body.qr, kiosk.kioskId, centre.timezone, new Date()),
        )
      } catch (err) {
        if (attempt === ATTEMPTS_MAX || !isBookingChanged(err)) throw err
      }
    }
  }

  private async attempt(
    tx: TenantTx,
    qr: string,
    kioskId: string,
    timezone: string,
    now: Date,
  ): Promise<SelfCheckInResultDto> {
    const settings = await tx.centreSettings.findFirstOrThrow({
      select: { ...CHECK_IN_MODE_SELECT, selfCheckInEnabled: true },
    })
    const mode = modeOf(settings)
    const { selfCheckInEnabled } = settings
    if (!selfCheckInEnabled || mode === 'off')
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.SELF_CHECK_IN_OFF, 'Self check-in is turned off.')
    // An unknown code and another centre's look the same: 404 (P2025, XC-3).
    const scanned = await tx.booking.findFirstOrThrow({
      where: { qrToken: qr, deletedAt: null },
      select: SELF_CHECK_IN_ROW_SELECT,
    })
    // The order's other courts at the same start (check-in plan P6), each with its own version.
    const siblings = await tx.booking.findMany({
      where: { orderId: scanned.orderId, startsAt: scanned.startsAt, id: { not: scanned.id }, deletedAt: null },
      select: SELF_CHECK_IN_ROW_SELECT,
      orderBy: [{ resource: { sortOrder: 'asc' } }, { resourceId: 'asc' }],
    })
    const { reason, opensAt } = checkInState(scanned, mode, now)
    if (reason === 'already_checked_in') {
      const checkedIn = siblings.filter((row) => row.status === BookingStatus.checked_in)
      return this.mapper.toResult([scanned, ...checkedIn], SelfCheckInOutcomeEnum.ALREADY_CHECKED_IN, timezone)
    }
    if (reason !== null) throw checkInNotAllowed([reason, ...(opensAt === null ? [] : [opensAt.toISOString()])])
    if (now >= scanned.endsAt) throw checkInNotAllowed(['ended'])
    // A sibling that cannot be checked in now, whatever the reason, is simply left for the desk.
    const open = siblings.filter((row) => checkInState(row, mode, now).allowed && now < row.endsAt)
    const findings = await this.reasons.evaluate(
      tx,
      [scanned, ...open].map((row) => checkInSubjectOf(row, timezone)),
      now,
    )
    const noReason = (id: string) => (findings.get(id)?.reasons.length ?? 0) === 0
    // Names nothing (§2.7): the tablet says only "see reception".
    if (!noReason(scanned.id))
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.SELF_CHECK_IN_NEEDS_DESK, 'Please see the reception.')
    const rows = [scanned, ...open.filter((row) => noReason(row.id))] as const
    await this.checkIns.checkInCore(tx, rows, findings, { method: CheckInMethod.self_service, kioskId }, now)
    return this.mapper.toResult(rows, SelfCheckInOutcomeEnum.CHECKED_IN, timezone)
  }

  private async touchKiosk(tx: TenantTx, kioskId: string, now: Date): Promise<void> {
    await tx.checkInKiosk.updateMany({
      where: {
        id: kioskId,
        OR: [{ lastUsedAt: null }, { lastUsedAt: { lte: new Date(now.getTime() - LAST_USED_THROTTLE_MS) } }],
      },
      data: { lastUsedAt: now },
    })
  }
}
