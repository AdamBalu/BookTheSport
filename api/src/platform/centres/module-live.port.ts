import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { BookingOrigin, BookingStatus, Prisma } from '../../../generated/prisma'
import { LocalDate } from '../../catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreModuleEnum } from '../../tenancy/centre-modules'

/** A tenant transaction: every reader sees one centre, by row level security. */
export type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/**
 * Centre modules design §5: what is live in a module, one ordered array behind this token, bound once in
 * `module-live.module.ts`; each domain's class lives with its domain, with its definition from §5.
 */
export const MODULE_LIVE_SOURCES = Symbol('MODULE_LIVE_SOURCES')

/** §5's item kinds. The console builds its sentence from them (§9.8). */
export enum ModuleLiveKindEnum {
  UPCOMING_BOOKINGS = 'upcoming_bookings',
  OPEN_BOOKINGS = 'open_bookings',
  UNPAID_ITEMS = 'unpaid_items',
  LIVE_PASSES = 'live_passes',
  LIVE_MEMBERSHIPS = 'live_memberships',
  LIVE_VOUCHERS = 'live_vouchers',
  CREDIT_BALANCES = 'credit_balances',
  REFUND_TO_CREDIT = 'refund_to_credit',
  TOP_UP_RULE = 'top_up_rule',
  LIVE_PAYMENTS = 'live_payments',
  LIVE_REFUNDS = 'live_refunds',
  UNCONFIRMED_CARDS = 'unconfirmed_cards',
}

/** An aggregate: nothing about a person leaves a reader (XC-20). `count` is null where no count applies. */
export interface ModuleLiveItem {
  kind: ModuleLiveKindEnum
  count: number | null
}

export interface ModuleLiveSource {
  readonly module: CentreModuleEnum
  /** In §5's order, with nothing for what isn't live. `today` is the centre's local date at `now`. */
  live(tx: TenantTx, now: Date, today: LocalDate): Promise<ModuleLiveItem[]>
}

/**
 * A booking that can still be cancelled, and so can still send money or a use back: confirmed and not started, as a
 * customer's and a staff cancellation both ask, or a hold about to be. §5's credit, voucher and pass readers share it.
 */
export const stillCancellableWhere = (now: Date) =>
  ({
    origin: { not: BookingOrigin.imported_history },
    deletedAt: null,
    startsAt: { gt: now },
    OR: [
      { status: { in: [BookingStatus.confirmed_unpaid, BookingStatus.confirmed_paid] } },
      { status: BookingStatus.held, holdExpiresAt: { gt: now } },
    ],
  }) satisfies Prisma.BookingWhereInput

/** A counted kind, or nothing when there are none. */
export const countedItem = (kind: ModuleLiveKindEnum, count: number): ModuleLiveItem[] =>
  count === 0 ? [] : [{ kind, count }]
