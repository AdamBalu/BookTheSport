import { PaymentStatus, Prisma, Tender } from '../../../generated/prisma'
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

const STAFF_ACCESS = { id: true, role: true, canRefund: true, canExport: true, deactivatedAt: true } as const

/** Read before the delete: who may get in at this centre now. */
export async function accessOf(tx: PlatformTx, centreId: string) {
  return {
    staff: await tx.staffMember.findMany({ where: { centreId }, select: { ...STAFF_ACCESS, updatedBy: true } }),
    kiosks: await tx.checkInKiosk.findMany({
      where: { centreId, revokedAt: { not: null } },
      select: { id: true, revokedAt: true, updatedBy: true },
    }),
  }
}

/**
 * Who may get in is not data to rewind. A staff member the snapshot also holds keeps the role, the permissions and the
 * deactivation they have now, and a tablet revoked since stays revoked. One invited or paired since goes with the snapshot:
 * that takes access away, and it is said in the runbook.
 */
export async function carryAccess(
  tx: PlatformTx,
  centreId: string,
  current: Awaited<ReturnType<typeof accessOf>>,
): Promise<{ staffAccessKept?: string[]; kiosksRevoked?: string[] }> {
  const restored = await tx.staffMember.findMany({ where: { centreId }, select: STAFF_ACCESS })
  const was = new Map(restored.map((member) => [member.id, member]))
  const staffAccessKept: string[] = []
  for (const { id, updatedBy, ...access } of current.staff) {
    const old = was.get(id)
    if (!old) continue
    const same =
      old.role === access.role &&
      old.canRefund === access.canRefund &&
      old.canExport === access.canExport &&
      old.deactivatedAt?.getTime() === access.deactivatedAt?.getTime()
    if (same) continue
    await tx.staffMember.update({ where: { id }, data: { ...access, updatedBy }, select: { id: true } })
    staffAccessKept.push(id)
  }
  const unrevoked = await tx.checkInKiosk.findMany({
    where: { centreId, revokedAt: null, id: { in: current.kiosks.map(({ id }) => id) } },
    select: { id: true },
  })
  const kiosksRevoked = unrevoked.map(({ id }) => id)
  for (const { id, revokedAt, updatedBy } of current.kiosks) {
    if (kiosksRevoked.includes(id)) {
      await tx.checkInKiosk.update({ where: { id }, data: { revokedAt, updatedBy }, select: { id: true } })
    }
  }
  return {
    ...(staffAccessKept.length > 0 ? { staffAccessKept } : {}),
    ...(kiosksRevoked.length > 0 ? { kiosksRevoked } : {}),
  }
}

const CUSTOMER_DECISIONS = {
  id: true,
  blockedAt: true,
  blockReason: true,
  blockedByStaffId: true,
  reminderEmails: true,
  trustedPayLater: true,
  bookingLimitLiftedAt: true,
} as const

/**
 * Read before the delete: what staff and customers decided about a customer, with whoever wrote each block, since a block's
 * author may go with the snapshot. Only rows someone touched: an import leaves `updatedBy` null, and its blocks are its own,
 * which undoing the import takes with it, as with its consents. An erased customer is the re-apply's, never this carry's.
 */
export async function customerDecisionsOf(tx: PlatformTx, centreId: string) {
  const customers = await tx.customerProfile.findMany({
    where: { centreId, anonymisedAt: null, updatedBy: { not: null } },
    select: { ...CUSTOMER_DECISIONS, updatedBy: true },
  })
  const authors = [...new Set(customers.flatMap(({ blockedByStaffId }) => blockedByStaffId ?? []))]
  return { customers, blockAuthors: await tx.staffMember.findMany({ where: { centreId, id: { in: authors } } }) }
}

/** Ids only (customers design §6.3), never a reason; a key with no id is left out. */
type CarriedCustomers = Partial<
  Record<
    | 'customersBlocked'
    | 'customersUnblocked'
    | 'remindersOff'
    | 'remindersOn'
    | 'payLaterOff'
    | 'payLaterOn'
    | 'bookingLimitLiftsKept'
    | 'blockAuthorsKept',
    string[]
  >
>

/**
 * CUS-7, BKG-5, BKG-7, NOT-1: a block, trusted pay later and a lifted booking limit are the centre's decisions and the
 * reminder toggle the customer's, and a restore undoes none of them. A customer in both keeps them as they are now, either
 * way; one only the snapshot holds comes back as it says, and one only the centre holds goes with the snapshot. A block needs its author (`customer_profile_block`), so an author the snapshot
 * doesn't hold stays as a deactivated staff member, who names the block and gets nobody in.
 */
export async function carryCustomerDecisions(
  tx: PlatformTx,
  centreId: string,
  current: Awaited<ReturnType<typeof customerDecisionsOf>>,
  now: Date,
): Promise<{ created: number; audit: CarriedCustomers }> {
  const restored = await tx.customerProfile.findMany({
    where: { centreId, anonymisedAt: null },
    select: CUSTOMER_DECISIONS,
  })
  const was = new Map(restored.map((customer) => [customer.id, customer]))
  const changed = current.customers.filter((customer) => {
    const old = was.get(customer.id)
    return old !== undefined && !(sameBlock(old, customer) && sameSettings(old, customer))
  })
  const { authorOf, blockAuthorsKept } = await keepBlockAuthors(tx, centreId, current.blockAuthors, changed, now)
  const audit: Required<CarriedCustomers> = {
    customersBlocked: [],
    customersUnblocked: [],
    remindersOff: [],
    remindersOn: [],
    payLaterOff: [],
    payLaterOn: [],
    bookingLimitLiftsKept: [],
    blockAuthorsKept,
  }
  for (const {
    id,
    updatedBy,
    reminderEmails,
    trustedPayLater,
    bookingLimitLiftedAt,
    blockedByStaffId,
    ...block
  } of changed) {
    const old = was.get(id)
    if (!old) continue
    await tx.customerProfile.update({
      where: { id },
      data: {
        ...block,
        blockedByStaffId: blockedByStaffId && authorOf(blockedByStaffId),
        reminderEmails,
        trustedPayLater,
        bookingLimitLiftedAt,
        updatedBy,
      },
      select: { id: true },
    })
    if (!sameBlock(old, { ...block, blockedByStaffId })) {
      ;(block.blockedAt ? audit.customersBlocked : audit.customersUnblocked).push(id)
    }
    if (old.reminderEmails !== reminderEmails) (reminderEmails ? audit.remindersOn : audit.remindersOff).push(id)
    if (old.trustedPayLater !== trustedPayLater) (trustedPayLater ? audit.payLaterOn : audit.payLaterOff).push(id)
    if (old.bookingLimitLiftedAt?.getTime() !== bookingLimitLiftedAt?.getTime()) audit.bookingLimitLiftsKept.push(id)
  }
  return {
    created: blockAuthorsKept.length,
    audit: Object.fromEntries(Object.entries(audit).filter(([, ids]) => ids.length > 0)),
  }
}

type CustomerBlock = Pick<
  Prisma.CustomerProfileGetPayload<{ select: typeof CUSTOMER_DECISIONS }>,
  'blockedAt' | 'blockReason' | 'blockedByStaffId'
>

const sameBlock = (a: CustomerBlock, b: CustomerBlock): boolean =>
  a.blockedAt?.getTime() === b.blockedAt?.getTime() &&
  a.blockReason === b.blockReason &&
  a.blockedByStaffId === b.blockedByStaffId

type CustomerSettings = Pick<
  Prisma.CustomerProfileGetPayload<{ select: typeof CUSTOMER_DECISIONS }>,
  'reminderEmails' | 'trustedPayLater' | 'bookingLimitLiftedAt'
>

const sameSettings = (a: CustomerSettings, b: CustomerSettings): boolean =>
  a.reminderEmails === b.reminderEmails &&
  a.trustedPayLater === b.trustedPayLater &&
  a.bookingLimitLiftedAt?.getTime() === b.bookingLimitLiftedAt?.getTime()

/**
 * The staff row each carried block names. One the snapshot doesn't hold comes back deactivated; one that returned under
 * another id, for the same account, is that row, as a second row would break the one-per-account unique.
 */
async function keepBlockAuthors(
  tx: PlatformTx,
  centreId: string,
  authors: Awaited<ReturnType<typeof customerDecisionsOf>>['blockAuthors'],
  changed: { blockedByStaffId: string | null }[],
  now: Date,
): Promise<{ authorOf: (staffId: string) => string; blockAuthorsKept: string[] }> {
  const needed = new Set(changed.map(({ blockedByStaffId }) => blockedByStaffId))
  const staff = await tx.staffMember.findMany({ where: { centreId }, select: { id: true, userAccountId: true } })
  const byId = new Map(staff.map(({ id }) => [id, id]))
  const byAccount = new Map(staff.map(({ id, userAccountId }) => [userAccountId, id]))
  const blockAuthorsKept: string[] = []
  for (const author of authors) {
    if (!needed.has(author.id) || byId.has(author.id)) continue
    const sameAccount = byAccount.get(author.userAccountId)
    if (sameAccount) {
      byId.set(author.id, sameAccount)
      continue
    }
    const data = { ...author, deactivatedAt: author.deactivatedAt ?? now }
    await tx.staffMember.create({ data, select: { id: true } })
    byId.set(author.id, author.id)
    blockAuthorsKept.push(author.id)
  }
  return { authorOf: (staffId) => byId.get(staffId) ?? staffId, blockAuthorsKept }
}

/** Read before the delete. Past the soft-delete filter on purpose: its `deletedAt` comes first, and this overrides it. */
export function removedWatchesOf(tx: PlatformTx, centreId: string) {
  return tx.bookingWatch.findMany({
    where: { centreId, deletedAt: { not: null } },
    select: { id: true, deletedAt: true },
  })
}

/**
 * BKG-16: a watch taken away since the snapshot stays away, so it can't send `watch_slot_free`, and the rows it left in the
 * outbox end stale. A watch added since goes with the snapshot. Nothing is created, so the post-check's count stands.
 */
export async function carryRemovedWatches(
  tx: PlatformTx,
  centreId: string,
  removed: Awaited<ReturnType<typeof removedWatchesOf>>,
): Promise<{ watchesRemoved?: string[] }> {
  const live = await tx.bookingWatch.findMany({ where: { centreId }, select: { id: true } })
  const here = new Set(live.map(({ id }) => id))
  const watchesRemoved: string[] = []
  for (const { id, deletedAt } of removed) {
    if (!here.has(id)) continue
    await tx.bookingWatch.update({ where: { id }, data: { deletedAt }, select: { id: true } })
    watchesRemoved.push(id)
  }
  return watchesRemoved.length > 0 ? { watchesRemoved } : {}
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
