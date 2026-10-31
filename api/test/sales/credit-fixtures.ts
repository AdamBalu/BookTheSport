import { LedgerTransactionKind, NotificationOutcome, OutboxStatus, Prisma } from '../../generated/prisma'
import { LocalDate, subtractMonths } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { postLedger } from '../../src/sales/ledger/posting'
import { jihAt } from '../utils/booking.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'

export const RULE_MONTHS = 12

/** When the last movement was, so a 12-month rule makes `lastDay` the expiry date. */
export const anchorFor = (lastDay: LocalDate): Date => jihAt(subtractMonths(lastDay, RULE_MONTHS), '12:00')

/** A sum on the account with no cause beyond the import that wrote it: the anchor is `occurredAt`. */
export const plantCredit = (tx: OwnerTx, profileId: string, amountMinor: number, occurredAt: Date) =>
  postLedger(tx, {
    kind: LedgerTransactionKind.opening_balance,
    actor: { kind: 'import', staffId: null },
    occurredAt,
    entries: [
      { account: { kind: 'system', system: 'migration_equity' }, amountMinor },
      { account: { kind: 'customer_credit', profileId }, amountMinor: 0 - amountMinor },
    ],
  })

export const warningKey = (profileId: string, lastDay: LocalDate) => `credit_expiry_warning:${profileId}:${lastDay}`

/** A warning for this date, in the state the send worker would have left it. */
export const plantWarning = (
  db: ExtendedPrismaClient,
  centreId: string,
  profileId: string,
  lastDay: LocalDate,
  state: { status: OutboxStatus; sentAt?: Date; outcome?: NotificationOutcome },
) =>
  inCentre(db, centreId, (tx) =>
    tx.notificationOutbox.create({
      data: {
        centreId,
        recipientProfileId: profileId,
        kind: 'credit_expiry_warning',
        language: 'cs',
        dedupeKey: warningKey(profileId, lastDay),
        payload: { expiresOn: lastDay, balanceMinor: 50_000 },
        sendAfter: new Date('2020-01-01T00:00:00.000Z'),
        ...state,
      },
    }),
  )

/** Every credit account of the centre and the transactions on them: nothing else of the ledger resets them. */
export async function clearCredit(tx: OwnerTx, centreId: string): Promise<void> {
  const accounts = {
    centreId,
    kind: { in: ['customer_credit', 'credit_breakage', 'migration_equity', 'revenue'] },
  } satisfies Prisma.LedgerAccountWhereInput
  const entries = await tx.ledgerEntry.findMany({
    where: { account: accounts },
    select: { transactionId: true },
    distinct: ['transactionId'],
    orderBy: { transactionId: 'asc' },
  })
  const transactionIds = entries.map((entry) => entry.transactionId)
  await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: transactionIds } } })
  await tx.ledgerTransaction.deleteMany({ where: { id: { in: transactionIds } } })
  await tx.ledgerAccount.deleteMany({ where: accounts })
}

/** An anonymised profile as an erasure leaves one, for a balance nobody can reach any more. */
export const plantAnonymised = async (tx: OwnerTx, centreId: string, at: Date): Promise<string> => {
  const { id } = await tx.customerProfile.create({
    data: { centreId, language: 'cs', trustedPayLater: true, deletedAt: at, anonymisedAt: at },
    select: { id: true },
  })
  return id
}
