import { HttpStatus, Injectable } from '@nestjs/common'

import {
  ActorKind,
  BillingDocument,
  BillingDocumentKind,
  DuePartPurpose,
  LedgerAccountKind,
  LedgerTransactionKind,
  OrderLineKind,
  Prisma,
  ProductKind,
  RefundReason,
  Tender,
} from '../../../generated/prisma'
import { LocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { creditAvailable, creditBalance } from '../ledger/balances'
import { creditExpiryEntries, postLedger } from '../ledger/posting'
import type { TenantTx } from '../settlement/settlement.port'
import { shownExpiryDateOf } from './credit-anchor'
import { TopUpRules } from './credit-rules'

/** The centre's credit rules (`CentreSettings`, credit design §3.1). */
export interface CreditRules extends TopUpRules {
  expiryMonths: number | null
  /** When an admin last changed `expiryMonths` (credit design §2.8): a warning from before it proves nothing. */
  expiryChangedAt: Date | null
  payoutAllowed: boolean
}

/** One transaction on the account, as the customer reads it: positive in, negative out (credit design §2.10). */
export interface CreditEntryRow {
  id: string
  kind: LedgerTransactionKind
  at: Date
  amountMinor: number
  orderId: string | null
  /** The first booking the transaction's order entries name. */
  bookingId: string | null
  /** Everything it settled was a fee part. */
  feeOnly: boolean
}

/** What a page of rows is labelled from, in a fixed number of reads, never from a stored label. */
export interface CreditEntryExtra {
  /** By booking id. */
  bookings: ReadonlyMap<string, { activityName: string; resourceName: string; startsAt: Date }>
  /** What a spend bought, by its order id: the line as sold (credit design §8.6). */
  products: ReadonlyMap<string, { kind: ProductKind; name: string }>
  /** A top-up's payment, by its order id. */
  payments: ReadonlyMap<string, { tender: Tender; channel: string | null }>
  /** A refund to credit, by its ledger transaction id. */
  refunds: ReadonlyMap<string, { reason: RefundReason }>
  /** A payout's refund, by its order id. */
  payouts: ReadonlyMap<string, { tender: Tender | null }>
  /** A payout's credit note, by its order id. */
  documents: ReadonlyMap<string, BillingDocument>
}

/** One transaction's sum on the account: the customer's money is the credit side, so negative is money in. */
interface AccountSum {
  id: string
  kind: LedgerTransactionKind
  at: Date
  sum: bigint
}

/** The entries of credit accounts, with their transactions. */
const ACCOUNT_ENTRIES = Prisma.sql`ledger_entry e
  JOIN ledger_account a ON a.centre_id = e.centre_id AND a.id = e.account_id AND a.kind = 'customer_credit'
  JOIN ledger_transaction t ON t.centre_id = e.centre_id AND t.id = e.transaction_id`

const minorOf = (sum: bigint | null): number => {
  const minor = Number(sum ?? 0n)
  if (!Number.isSafeInteger(minor)) throw new Error('A ledger balance is out of the safe integer range.')
  return minor
}

const ordersOf = (rows: readonly CreditEntryRow[], kind: LedgerTransactionKind): string[] => [
  ...new Set(rows.flatMap((row) => (row.kind === kind && row.orderId !== null ? [row.orderId] : []))),
]

/**
 * The credit domain's reads and its one lock (credit design §2.1, §2.2, §6). Everything that takes credit down calls
 * `lock` first, after any order locks, and reads `available`; `balance` is for display and the erasure blocker only.
 * Nothing here decides a route: `src/payments/credit` calls it, in the caller's transaction.
 */
@Injectable()
export class CreditService {
  /**
   * `SELECT … FOR UPDATE` on the profile's credit account, until the transaction ends. Without it a stale read would pass
   * the version check and trip the deferred not-below-zero trigger at COMMIT: a 500, and on PGlite a silent rollback. A
   * profile with no account has nothing to take down, so there is nothing to lock.
   */
  async lock(tx: TenantTx, profileId: string): Promise<void> {
    await tx.$queryRaw`
      SELECT a.id FROM ledger_account a
      WHERE a.centre_id = app_current_centre_id() AND a.kind = 'customer_credit'
        AND a.customer_profile_id = ${profileId}::uuid
      FOR UPDATE`
  }

  /** The lock, then 409 `CREDIT_INSUFFICIENT [availableMinor]` when `amountMinor` is more than what is available. */
  async lockAtLeast(tx: TenantTx, profileId: string, amountMinor: number, now: Date): Promise<void> {
    await this.lock(tx, profileId)
    const availableMinor = await this.available(tx, profileId, now)
    if (amountMinor > availableMinor)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CREDIT_INSUFFICIENT,
        'This is more than the credit available.',
        [String(availableMinor)],
      )
  }

  balance(tx: TenantTx, profileId: string): Promise<number> {
    return creditBalance(tx, profileId)
  }

  /**
   * `available` at the switch to live: a test payment still open reserves nothing, because it can never confirm once the
   * centre is live (`PaymentConfirmer`). Left reserved, its sum would stay on the balance when it lapses.
   */
  availableAtSwitch(tx: TenantTx, profileId: string, now: Date): Promise<number> {
    return creditAvailable(tx, profileId, now, 'real_money')
  }

  available(tx: TenantTx, profileId: string, now: Date): Promise<number> {
    return creditAvailable(tx, profileId, now)
  }

  async rules(tx: TenantTx): Promise<CreditRules> {
    const settings = await tx.centreSettings.findFirstOrThrow({
      select: {
        creditTopUpPresetsMinor: true,
        creditCustomAmountAllowed: true,
        creditCustomMinMinor: true,
        creditCustomMaxMinor: true,
        creditExpiryMonths: true,
        creditExpiryChangedAt: true,
        creditPayoutAllowed: true,
      },
    })
    return {
      presetsMinor: settings.creditTopUpPresetsMinor,
      customAllowed: settings.creditCustomAmountAllowed,
      customMinMinor: settings.creditCustomMinMinor,
      customMaxMinor: settings.creditCustomMaxMinor,
      expiryMonths: settings.creditExpiryMonths,
      expiryChangedAt: settings.creditExpiryChangedAt,
      payoutAllowed: settings.creditPayoutAllowed,
    }
  }

  /** The day the balance really lapses (credit design §2.8); null with no rule or nothing to lapse. */
  async expiryDate(
    tx: TenantTx,
    profileId: string,
    { balanceMinor, rules, timezone }: { balanceMinor: number; rules: CreditRules; timezone: string },
  ): Promise<LocalDate | null> {
    if (balanceMinor <= 0) return null
    return shownExpiryDateOf(tx, profileId, { months: rules.expiryMonths, timezone, changedAt: rules.expiryChangedAt })
  }

  /** A page of the account, newest first, with what labels it. A wallet row is one transaction (credit design §2.10). */
  async entries(
    tx: TenantTx,
    profileId: string,
    page: { take: number; skip: number },
  ): Promise<{ rows: CreditEntryRow[]; extra: CreditEntryExtra; total: number }> {
    const sums = await tx.$queryRaw<AccountSum[]>`
      SELECT t.id, t.kind, t.occurred_at AS at, SUM(e.amount_minor)::bigint AS sum
      FROM ${ACCOUNT_ENTRIES}
      WHERE e.centre_id = app_current_centre_id() AND a.customer_profile_id = ${profileId}::uuid
      GROUP BY t.id, t.kind, t.occurred_at
      ORDER BY t.occurred_at DESC, t.id DESC
      LIMIT ${page.take} OFFSET ${page.skip}`
    const [count] = await tx.$queryRaw<{ total: bigint }[]>`
      SELECT COUNT(DISTINCT e.transaction_id)::bigint AS total
      FROM ${ACCOUNT_ENTRIES}
      WHERE e.centre_id = app_current_centre_id() AND a.customer_profile_id = ${profileId}::uuid`
    const rows = await this.withOrderFacts(tx, sums)
    return { rows, extra: await this.labelsOf(tx, rows), total: minorOf(count?.total ?? null) }
  }

  /** The newest money in by a top-up, for the reception's card (credit design §4). */
  async lastTopUp(
    tx: TenantTx,
    profileId: string,
  ): Promise<{ at: Date; amountMinor: number; tender: Tender | null } | null> {
    const sums = await tx.$queryRaw<AccountSum[]>`
      SELECT t.id, t.kind, t.occurred_at AS at, SUM(e.amount_minor)::bigint AS sum
      FROM ${ACCOUNT_ENTRIES}
      WHERE e.centre_id = app_current_centre_id() AND a.customer_profile_id = ${profileId}::uuid
        AND t.kind = 'credit_top_up'
      GROUP BY t.id, t.kind, t.occurred_at
      HAVING SUM(e.amount_minor) < 0
      ORDER BY t.occurred_at DESC, t.id DESC
      LIMIT 1`
    const [row] = await this.withOrderFacts(tx, sums)
    if (row === undefined) return null
    const payments = await this.topUpPayments(tx, ordersOf([row], LedgerTransactionKind.credit_top_up))
    const payment = row.orderId === null ? undefined : payments.get(row.orderId)
    return { at: row.at, amountMinor: row.amountMinor, tender: payment?.tender ?? null }
  }

  /**
   * What expiry took and nothing has put back: all a restore can return (credit design §2.8). A merge moves the balance and
   * leaves the rows, so what lapsed on a merged duplicate counts here too. It is one net: a restore on the survivor brings
   * the whole of it to 0, so it can never give the same money twice.
   */
  async restorable(tx: TenantTx, profileId: string): Promise<number> {
    const [row] = await tx.$queryRaw<{ sum: bigint | null }[]>`
      SELECT SUM(e.amount_minor)::bigint AS sum
      FROM ${ACCOUNT_ENTRIES}
      WHERE e.centre_id = app_current_centre_id()
        AND a.customer_profile_id IN (
          SELECT p.id FROM customer_profile p
          WHERE p.centre_id = app_current_centre_id()
            AND (p.id = ${profileId}::uuid OR p.merged_into_id = ${profileId}::uuid)
        )
        AND t.kind = 'credit_expiry'`
    return Math.max(0, minorOf(row?.sum ?? null))
  }

  /**
   * Puts back the whole net of what expiry took, by the same kind with opposite signs, under the lock so two admins cannot
   * both do it. It only ever returns what lapsed, and the net is 0 afterwards. The new entry moves the anchor, so the money
   * cannot lapse again the next night (credit design §2.8).
   */
  async restoreExpired(
    tx: TenantTx,
    profileId: string,
    { expectedMinor, staffId, now }: { expectedMinor: number; staffId: string; now: Date },
  ): Promise<{ transactionId: string; amountMinor: number }> {
    await this.lock(tx, profileId)
    const amountMinor = await this.restorable(tx, profileId)
    if (amountMinor === 0)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CREDIT_NOTHING_EXPIRED,
        'No expired credit is left to restore.',
      )
    if (amountMinor !== expectedMinor)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CONFLICT, 'The expired credit changed in the meantime.')
    const posted = await postLedger(tx, {
      kind: LedgerTransactionKind.credit_expiry,
      actor: { kind: ActorKind.staff, staffId },
      occurredAt: now,
      entries: creditExpiryEntries(profileId, 0 - amountMinor),
    })
    if (posted === null) throw new Error('A restore of a positive amount posted nothing.')
    return { transactionId: posted.transactionId, amountMinor }
  }

  /** Each row with the order, booking and purpose its transaction's order entries name, in posting order. */
  private async withOrderFacts(tx: TenantTx, sums: readonly AccountSum[]): Promise<CreditEntryRow[]> {
    const entries = await tx.ledgerEntry.findMany({
      where: { transactionId: { in: sums.map((row) => row.id) }, account: { kind: LedgerAccountKind.order } },
      select: {
        transactionId: true,
        bookingId: true,
        account: { select: { orderId: true } },
        orderDuePart: { select: { purpose: true } },
      },
      orderBy: { id: 'asc' },
    })
    return sums.map((row) => {
      const own = entries.filter((entry) => entry.transactionId === row.id)
      return {
        id: row.id,
        kind: row.kind,
        at: row.at,
        amountMinor: 0 - minorOf(row.sum),
        orderId: own[0]?.account.orderId ?? null,
        bookingId: own.find((entry) => entry.bookingId !== null)?.bookingId ?? null,
        feeOnly: own.length > 0 && own.every((entry) => entry.orderDuePart?.purpose === DuePartPurpose.fee),
      }
    })
  }

  private async labelsOf(tx: TenantTx, rows: readonly CreditEntryRow[]): Promise<CreditEntryExtra> {
    const payoutOrders = ordersOf(rows, LedgerTransactionKind.credit_payout)
    const bookings = await tx.booking.findMany({
      where: { id: { in: rows.flatMap((row) => (row.bookingId === null ? [] : [row.bookingId])) } },
      select: { id: true, startsAt: true, activity: { select: { name: true } }, resource: { select: { name: true } } },
    })
    const refunds = await tx.refund.findMany({
      where: {
        ledgerTransactionId: {
          in: rows.filter((row) => row.kind === LedgerTransactionKind.refund).map((row) => row.id),
        },
      },
      select: { ledgerTransactionId: true, reason: true },
    })
    const payouts = await tx.refund.findMany({
      where: { orderId: { in: payoutOrders }, reason: RefundReason.credit_payout },
      select: { orderId: true, tender: true },
    })
    const documents = await tx.billingDocument.findMany({
      where: { orderId: { in: payoutOrders }, kind: BillingDocumentKind.credit_note },
    })
    const products = await tx.orderLine.findMany({
      where: { orderId: { in: ordersOf(rows, LedgerTransactionKind.credit_spend) }, kind: OrderLineKind.product },
      select: { orderId: true, label: true, product: { select: { kind: true } } },
    })
    return {
      bookings: new Map(
        bookings.map((booking) => [
          booking.id,
          { activityName: booking.activity.name, resourceName: booking.resource.name, startsAt: booking.startsAt },
        ]),
      ),
      products: new Map(
        products.flatMap(({ orderId, label, product }) =>
          product === null || label === null ? [] : [[orderId, { kind: product.kind, name: label }]],
        ),
      ),
      payments: await this.topUpPayments(tx, ordersOf(rows, LedgerTransactionKind.credit_top_up)),
      refunds: new Map(refunds.map((refund) => [refund.ledgerTransactionId, { reason: refund.reason }])),
      payouts: new Map(payouts.map((refund) => [refund.orderId, { tender: refund.tender }])),
      documents: new Map(
        documents.flatMap((document) => (document.orderId === null ? [] : [[document.orderId, document]])),
      ),
    }
  }

  /** An attempt is its own order (credit design §2.3), so a top-up order has the one payment. */
  private async topUpPayments(
    tx: TenantTx,
    orderIds: readonly string[],
  ): Promise<Map<string, { tender: Tender; channel: string | null }>> {
    const parts = await tx.paymentPart.findMany({
      where: { orderId: { in: [...orderIds] } },
      select: { orderId: true, payment: { select: { tender: true, channel: true } } },
    })
    return new Map(parts.map((part) => [part.orderId, part.payment]))
  }
}
