import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { NotificationOutcome, OutboxStatus } from '../../generated/prisma'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { OutboxRowView } from './notification-source.port'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

const MINUTE_MS = 60_000
/** A row still `sending` after this belongs to a run that died (design §5.1). Longer than any live run (§5.2). */
const LEASE_MS = 15 * MINUTE_MS
/** The delay after failed attempt 1, 2, 3, 4 (design §5.2); the fifth failure is final. */
const BACKOFF_MS = [5, 15, 60, 240].map((minutes) => minutes * MINUTE_MS)
const MAX_ATTEMPTS = BACKOFF_MS.length + 1
const UNAVAILABLE_RETRY_MS = MINUTE_MS

/** A claimed row, with the attempt it is on: the backoff depends on it, a source does not. */
export type ClaimedRow = OutboxRowView & { attempts: number }

export type SettleResult =
  | { status: typeof OutboxStatus.sent }
  | { status: typeof OutboxStatus.skipped | typeof OutboxStatus.failed; outcome: NotificationOutcome }
  | { status: typeof OutboxStatus.pending; sendAfter: Date }

/** Design §5.2: the row after a temporary failure on its `attempts`-th attempt. Pure. */
export const afterTemporaryFailure = (attempts: number, now: Date): SettleResult => {
  const delay = BACKOFF_MS[attempts - 1]
  return delay === undefined
    ? { status: OutboxStatus.failed, outcome: NotificationOutcome.retries_exhausted }
    : { status: OutboxStatus.pending, sendAfter: new Date(now.getTime() + delay) }
}

/**
 * Design §5.1: rows whose run died go back to `pending`, or end `failed` when that was their last attempt. The attempt
 * stays counted: the run may have crashed on this very row. Returns the rows that ended.
 */
export async function leaseLapsed(tx: TenantTx, now: Date): Promise<Pick<ClaimedRow, 'id' | 'kind'>[]> {
  const lapsed = { status: OutboxStatus.sending, claimedAt: { lt: new Date(now.getTime() - LEASE_MS) } }
  const exhausted = await tx.notificationOutbox.updateManyAndReturn({
    where: { ...lapsed, attempts: { gte: MAX_ATTEMPTS } },
    data: { status: OutboxStatus.failed, outcome: NotificationOutcome.retries_exhausted },
    select: { id: true, kind: true },
  })
  await tx.notificationOutbox.updateMany({ where: lapsed, data: { status: OutboxStatus.pending, claimedAt: null } })
  return exhausted
}

/**
 * Design §5.1, §5.3: takes up to `size` due rows of the transaction's centre (RLS is the filter). `SKIP LOCKED` and the
 * `sending` status give overlapping runs disjoint rows. The attempt is counted here, so a crash cannot lose it.
 * The instant goes in as text with its zone, and `updated_at`, which has no zone, holds UTC: neither depends on the
 * session's time zone.
 */
export async function claimBatch(tx: TenantTx, now: Date, size: number): Promise<ClaimedRow[]> {
  const at = now.toISOString()
  const claimed = await tx.$queryRaw<{ id: string }[]>`
    UPDATE notification_outbox
    SET status = 'sending', claimed_at = ${at}::timestamptz, attempts = attempts + 1,
      updated_at = (${at}::timestamptz AT TIME ZONE 'UTC')
    WHERE id IN (
      SELECT id FROM notification_outbox
      WHERE status = 'pending' AND send_after <= ${at}::timestamptz AND deleted_at IS NULL
      ORDER BY send_after, id
      LIMIT ${size}::int
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id`
  if (claimed.length === 0) return []
  return tx.notificationOutbox.findMany({
    where: { id: { in: claimed.map(({ id }) => id) } },
    select: {
      id: true,
      kind: true,
      language: true,
      recipientProfileId: true,
      payload: true,
      dedupeKey: true,
      createdAt: true,
      attempts: true,
    },
    orderBy: [{ sendAfter: 'asc' }, { id: 'asc' }],
  })
}

const dataOf = (result: SettleResult, now: Date) => {
  switch (result.status) {
    case OutboxStatus.sent:
      return { status: result.status, sentAt: now }
    case OutboxStatus.pending:
      return { status: result.status, sendAfter: result.sendAfter, claimedAt: null }
    default:
      return { status: result.status, outcome: result.outcome }
  }
}

/** Design §5.2: the attempt's result. Only a row still `sending` changes. */
export async function settle(tx: TenantTx, id: string, result: SettleResult, now: Date): Promise<void> {
  await tx.notificationOutbox.updateMany({ where: { id, status: OutboxStatus.sending }, data: dataOf(result, now) })
}

/** Claimed rows go back as they were, due at `sendAfter`: the attempt the claim counted did not happen. */
async function unclaim(tx: TenantTx, ids: readonly string[], sendAfter: Date): Promise<void> {
  await tx.notificationOutbox.updateMany({
    where: { id: { in: [...ids] }, status: OutboxStatus.sending },
    data: { status: OutboxStatus.pending, attempts: { decrement: 1 }, claimedAt: null, sendAfter },
  })
}

/** Design §5.2: the mail server is unavailable. These rows go back as they were: an outage burns no attempts. */
export const releaseClaimed = (tx: TenantTx, ids: readonly string[], now: Date): Promise<void> =>
  unclaim(tx, ids, new Date(now.getTime() + UNAVAILABLE_RETRY_MS))

/** A source said not yet (`MailDeferred`): nothing failed, so it burns no attempt either. */
export const deferClaimed = (tx: TenantTx, id: string, until: Date): Promise<void> => unclaim(tx, [id], until)
