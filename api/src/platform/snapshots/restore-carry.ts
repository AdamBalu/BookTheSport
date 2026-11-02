import { PaymentStatus, Tender } from '../../../generated/prisma'
import { activeSupportGrantWhere } from '../../auth/authorization/support-grant.reader'
import { PlatformTx } from '../db/platform-db.service'

/** Read before the delete. */
export function gatewayAccountsOf(tx: PlatformTx, centreId: string) {
  return tx.paymentGatewayAccount.findMany({ where: { centreId }, orderBy: { id: 'asc' } })
}

interface CarriedGateway {
  /** New rows, for the post-check's count. */
  created: number
  voidTestMoneyAgain: boolean
  /** What the centre's audit entry says about it; empty when the restore changed nothing here. */
  audit: { gatewayWentLiveAt?: Date; gatewayAccountsKept?: number }
}

/**
 * ADR-0126: going live is one-way, and a merchant connection is a fact outside this database, which a restore can't rewind.
 * A centre that has gone live keeps every account row as it is now, whether the snapshot held it older or not at all, and a
 * row only the snapshot holds stays for its payments, archived. A centre that never went live gets the archive's rows: test
 * merchants, nothing real stands on them. Everything is archived first, for `payment_gateway_account_one_active`.
 */
export async function carryGatewayAccounts(
  tx: PlatformTx,
  centreId: string,
  current: Awaited<ReturnType<typeof gatewayAccountsOf>>,
  now: Date,
): Promise<CarriedGateway> {
  const wentLiveAt = current.find((account) => account.wentLiveAt !== null)?.wentLiveAt
  if (!wentLiveAt) return { created: 0, voidTestMoneyAgain: false, audit: {} }
  const restored = await tx.paymentGatewayAccount.findMany({
    where: { centreId },
    select: { id: true, wentLiveAt: true },
  })
  const here = new Set(restored.map(({ id }) => id))
  await tx.paymentGatewayAccount.updateMany({ where: { centreId, archivedAt: null }, data: { archivedAt: now } })
  let created = 0
  for (const { id, ...account } of current) {
    if (here.has(id)) {
      await tx.paymentGatewayAccount.update({ where: { id }, data: account, select: { id: true } })
    } else {
      await tx.paymentGatewayAccount.create({ data: { id, ...account }, select: { id: true } })
      created += 1
    }
  }
  const behindTheSwitch = restored.every((account) => account.wentLiveAt === null)
  return {
    created,
    voidTestMoneyAgain: behindTheSwitch,
    audit: {
      ...(behindTheSwitch ? { gatewayWentLiveAt: wentLiveAt } : {}),
      ...(created > 0 ? { gatewayAccountsKept: created } : {}),
    },
  }
}

/** Read before the delete. */
export function supportGrantsOf(tx: PlatformTx, centreId: string) {
  return tx.supportGrant.findMany({ where: { centreId }, orderBy: { id: 'asc' } })
}

/** Ids only (customers design §6.3); a key with no id is left out, so a restore that changed nothing says nothing. */
type CarriedGrants = Partial<
  Record<
    | 'supportGrantsRevoked'
    | 'supportGrantsDeclined'
    | 'supportGrantsApproved'
    | 'supportGrantsKept'
    | 'supportGrantsEnded',
    string[]
  >
>

/**
 * XC-20: a grant is the centre's decision about who reads its customers, and a platform admin needs no grant to restore, so
 * no restore may undo it. Every grant the centre has stays as it is now: revoked and declined stay so, one approved since
 * keeps its approval and its own `validUntil`, and one the snapshot doesn't hold stays on the centre's list, where it can
 * still be revoked. Its approver, if the restore took that staff row away, is no longer named (the audit log still does).
 * A live grant only the archive holds is one nobody can vouch for, here or in another database: it comes back revoked.
 */
export async function carrySupportGrants(
  tx: PlatformTx,
  centreId: string,
  current: Awaited<ReturnType<typeof supportGrantsOf>>,
  now: Date,
): Promise<{ created: number; audit: CarriedGrants }> {
  const restored = new Map(
    (
      await tx.supportGrant.findMany({
        where: { centreId },
        select: { id: true, approvedAt: true, declinedAt: true, revokedAt: true },
      })
    ).map((grant) => [grant.id, grant]),
  )
  const staff = await tx.staffMember.findMany({ where: { centreId }, select: { id: true } })
  const staffHere = new Set(staff.map(({ id }) => id))
  const audit: Required<CarriedGrants> = {
    supportGrantsRevoked: [],
    supportGrantsDeclined: [],
    supportGrantsApproved: [],
    supportGrantsKept: [],
    supportGrantsEnded: [],
  }
  for (const { id, grantedByStaffId, ...grant } of current) {
    const data = {
      ...grant,
      grantedByStaffId: grantedByStaffId && staffHere.has(grantedByStaffId) ? grantedByStaffId : null,
    }
    const was = restored.get(id)
    if (!was) {
      await tx.supportGrant.create({ data: { id, ...data }, select: { id: true } })
      audit.supportGrantsKept.push(id)
      continue
    }
    await tx.supportGrant.update({ where: { id }, data, select: { id: true } })
    if (!was.revokedAt && grant.revokedAt) audit.supportGrantsRevoked.push(id)
    else if (!was.declinedAt && grant.declinedAt) audit.supportGrantsDeclined.push(id)
    else if (!was.approvedAt && grant.approvedAt) audit.supportGrantsApproved.push(id)
  }
  const onlyInTheArchive = await tx.supportGrant.findMany({
    where: { ...activeSupportGrantWhere(now), centreId, id: { notIn: current.map(({ id }) => id) } },
    select: { id: true },
  })
  audit.supportGrantsEnded = onlyInTheArchive.map(({ id }) => id)
  if (onlyInTheArchive.length > 0) {
    await tx.supportGrant.updateMany({ where: { id: { in: audit.supportGrantsEnded } }, data: { revokedAt: now } })
  }
  return {
    created: audit.supportGrantsKept.length,
    audit: Object.fromEntries(Object.entries(audit).filter(([, ids]) => ids.length > 0)),
  }
}

/**
 * Real card money since the snapshot, which the restore takes off the books while it stays moved: the console's dialog says
 * so before the restore (`platform.restore.caption`), the `pre_restore` snapshot holds the rows, and this says how much.
 */
export interface LeftBehind {
  livePayments: number
  livePaymentsMinor: number
  liveRefunds: number
}

/** Read before the delete. A refund since the snapshot of a payment older than it is one the restored state may repeat. */
export async function leftBehindSince(tx: PlatformTx, centreId: string, takenAt: Date): Promise<LeftBehind> {
  const payments = await tx.payment.aggregate({
    where: {
      centreId,
      tender: Tender.gateway,
      testMode: false,
      status: PaymentStatus.paid,
      paidAt: { gt: takenAt },
    },
    _count: true,
    _sum: { amountMinor: true },
  })
  const liveRefunds = await tx.refund.count({
    where: { centreId, createdAt: { gt: takenAt }, payment: { tender: Tender.gateway, testMode: false } },
  })
  return { livePayments: payments._count, livePaymentsMinor: payments._sum.amountMinor ?? 0, liveRefunds }
}
