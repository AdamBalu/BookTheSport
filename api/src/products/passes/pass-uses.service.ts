import { HttpStatus, Injectable } from '@nestjs/common'

import { PassAdjustReason, PassUseKind, Prisma } from '../../../generated/prisma'
import { LocalDate, toLocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { drawValue } from './pass-coverage'

type LedgerActor = Parameters<LedgerService['post']>[1]['actor']

/** What a write on a pass reads of it, under its lock. */
const LOCKED_PASS = {
  id: true,
  holderProfileId: true,
  validFrom: true,
  validUntil: true,
  voidedAt: true,
  membershipId: true,
  holder: { select: { mergedIntoId: true } },
  allowances: {
    select: {
      id: true,
      activityId: true,
      usesGranted: true,
      minutesPerUse: true,
      valuePerUseMinor: true,
      version: true,
      activity: { select: { bookable: true, archivedAt: true, paymentMethods: true } },
      uses: { select: { delta: true } },
    },
  },
} satisfies Prisma.PassSelect

export type LockedPass = Prisma.PassGetPayload<{ select: typeof LOCKED_PASS }>
export type LockedAllowance = LockedPass['allowances'][number]

/**
 * Whether a service's uses go through a booking rather than the desk: a bookable one, while Rezervace is on (centre modules
 * design §2, 16), that is not archived. Archiving stops new sales and bookings, never the use of what was already sold.
 */
export const usedThroughBooking = (
  activity: { bookable: boolean; archivedAt: Date | null },
  reservationsOn: boolean,
): boolean => activity.bookable && activity.archivedAt === null && reservationsOn

export const remainingOf = (allowance: { usesGranted: number; uses: readonly { delta: number }[] }): number =>
  allowance.uses.reduce((sum, use) => sum + use.delta, allowance.usesGranted)

/**
 * Whether the date falls within a pass's validity, by local dates only (passes design §15 case 12). A court asks with its
 * date of play, whenever it is booked; a desk visit asks with today.
 */
export const validOn = (pass: Pick<LockedPass, 'validFrom' | 'validUntil'>, date: LocalDate): boolean =>
  toLocalDate(pass.validFrom) <= date && (pass.validUntil === null || date <= toLocalDate(pass.validUntil))

export const passNotApplicable = (message: string) =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.PASS_NOT_APPLICABLE, message)

export const holdingVoid = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.HOLDING_VOID, 'This holding has been voided.')

/** One row of `PassUse`, append-only. */
interface PassUseWrite {
  kind: PassUseKind
  delta: number
  bookingId: string | null
  reason: PassAdjustReason | null
  clientRequestId: string | null
}

/**
 * The one way uses move (passes design §8.6): the pass's row lock, so a second writer waits and reads what the first left;
 * the allowance's `version`; then the caller's posting, whose own `version` bump and deferred guard are the last word.
 */
@Injectable()
export class PassUsesService {
  constructor(private readonly ledger: LedgerService) {}

  /** The pass as it is now, locked until the transaction ends. Gone or foreign is a 404 (P2025 through the filter). */
  async lock(tx: TenantTx, passId: string): Promise<LockedPass> {
    await this.lockRow(tx, passId)
    return this.read(tx, passId)
  }

  /** The row's lock alone, for a caller that reads on its own. */
  async lockRow(tx: TenantTx, passId: string): Promise<void> {
    await tx.$queryRaw`
      SELECT p.id FROM product_pass p
      WHERE p.centre_id = app_current_centre_id() AND p.id = ${passId}::uuid
      FOR NO KEY UPDATE`
  }

  /** The pass as it is now, unlocked: what a preview reads. */
  read(tx: TenantTx, passId: string): Promise<LockedPass> {
    return tx.pass.findUniqueOrThrow({ where: { id: passId }, select: LOCKED_PASS })
  }

  /** Remaining uses per allowance, less what live gateway payments reserve; never below 0. */
  async available(tx: TenantTx, pass: Pick<LockedPass, 'allowances'>, now: Date): Promise<Map<string, number>> {
    const reserved = await this.ledger.reservedUsesOf(
      tx,
      pass.allowances.map((allowance) => allowance.id),
      now,
    )
    return new Map(
      pass.allowances.map((allowance) => [
        allowance.id,
        Math.max(0, remainingOf(allowance) - (reserved.get(allowance.id) ?? 0)),
      ]),
    )
  }

  /**
   * The value of drawing `uses`, of which `valuedUses` have value behind them: per use, or what is left on the account when
   * the whole pass reaches 0 (E18).
   */
  async valueOfDraw(
    tx: TenantTx,
    pass: LockedPass,
    allowance: LockedAllowance,
    uses: number,
    valuedUses: number = uses,
  ): Promise<number> {
    const usesLeft = pass.allowances.reduce((sum, row) => sum + remainingOf(row), 0)
    const balances = await this.ledger.passBalances(tx, [pass.id])
    return drawValue({
      uses: valuedUses,
      valuePerUseMinor: allowance.valuePerUseMinor,
      usesLeftAfter: usesLeft - uses,
      balanceMinor: balances.get(pass.id) ?? 0,
    })
  }

  async write(
    tx: TenantTx,
    allowance: Pick<LockedAllowance, 'id' | 'version'>,
    use: PassUseWrite,
    actor: LedgerActor,
    centreId: string,
  ): Promise<string> {
    const { count } = await tx.passAllowance.updateMany({
      where: { id: allowance.id, version: allowance.version },
      data: { version: { increment: 1 } },
    })
    if (count === 0)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CONFLICT, 'This pass has just changed; try again.')
    const { uid } = await tx.passUse.create({
      data: {
        centreId,
        allowanceId: allowance.id,
        bookingId: use.bookingId,
        actorStaffId: actor.staffId,
        actorKind: actor.kind,
        kind: use.kind,
        delta: use.delta,
        reason: use.reason,
        clientRequestId: use.clientRequestId,
      },
      select: { uid: true },
    })
    return uid
  }
}
