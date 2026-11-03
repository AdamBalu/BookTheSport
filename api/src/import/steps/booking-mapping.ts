import { cell, instantCell, intCell } from './step-sql'

/*
 * Data migration design §8.1's mapping table, as SQL over a staged row `r`. `check` already refused a past `upcoming`, a future
 * `played` and an `on_hold`, so the source's status alone decides. One place, so a created row and a changed one read alike.
 */

/** A booking still to take place: only this one is under XC-7, owes anything and posts (design §7.1, §20 case 1). */
export const IS_UPCOMING = `${cell('status')} = 'upcoming'`

export const AMOUNT = intCell('amount')
/** Required on a future booking (design §3.3), so absent means a past one nobody recorded a payment for. */
export const PAID = `coalesce(${intCell('paid_amount')}, 0)`

export const STORED_STATUS = `(CASE ${cell('status')}
    WHEN 'played' THEN 'completed'
    WHEN 'no_show' THEN 'no_show'
    WHEN 'cancelled' THEN 'cancelled'
    ELSE CASE WHEN ${PAID} >= ${AMOUNT} THEN 'confirmed_paid' ELSE 'confirmed_unpaid' END
  END)::booking_status`

export const ORIGIN = `(CASE WHEN ${IS_UPCOMING} THEN 'imported' ELSE 'imported_history' END)::booking_origin`

export const PAY_LATER = `(${IS_UPCOMING} AND ${PAID} < ${AMOUNT})`

export const SOURCE = `coalesce(${cell('channel')}, 'desk')::booking_source`

export const STARTS_AT = instantCell('starts_at')
export const ENDS_AT = instantCell('ends_at')

/** `bookings.prepare` wrote it: the order a row belongs to, the same uuid in every chunk an order spans. */
export const ORDER_TARGET = `(${cell('_order_target')})::uuid`

/** The stored statuses after which a booking owes nothing more of its charge, as the native write-down (payments §2.3). */
export const ENDED_STATUSES: readonly string[] = ['cancelled', 'no_show']

/**
 * Review H1: anything posted on this booking by anyone but the import, a settlement or a refund above all. `syncPaid` moves
 * `version` only when the status changes, so a part payment at the desk leaves it at 0, and only the ledger says so.
 */
export const HOLDS_MONEY_FROM_HERE = (booking: string): string => `EXISTS (SELECT 1 FROM ledger_entry e
  JOIN ledger_transaction t ON t.id = e.transaction_id WHERE e.booking_id = ${booking}.id AND t.actor_kind <> 'import')`

/** Design §5.3: only an `imported` booking nobody touched follows the source: `check` says so, and `commit` writes by the same words. */
export const followsSource = (booking: string): string =>
  `(${booking}.origin = 'imported' AND ${booking}.version = 0 AND NOT ${HOLDS_MONEY_FROM_HERE(booking)})`

/** Design §8.1: one archived, tier-less version per centre, so no history row depends on a real rule. Its id is its name. */
export const HISTORY_POLICY_ID = `md5('import-history-policy:' || r.centre_id::text)::uuid`

/**
 * Where a debt's due part starts (design §7.2, M30). A debt of kind `charge` on a past booking's order has purpose `charge`, and
 * every reader of an order's charge part takes the lowest `seq` with that purpose. So a part from here on is never taken for it,
 * and a charge part a later load adds to that order still comes first.
 */
export const DEBT_SEQ_FROM = 1_000
