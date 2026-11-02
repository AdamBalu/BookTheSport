import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { accountIdOf } from './auth.utils'
import { inCentre } from './centre.utils'

const HOUR_MS = 3_600_000
/** A second platform admin's account (no realm user): its grants must never admit test-platform-admin. */
const OTHER_ADMIN = { keycloakSubject: '00000000-0000-4000-8000-0000000003ff', email: 'jina.podpora@example.cz' }

export type SupportGrantShape = 'pending' | 'active' | 'expired' | 'lapsed' | 'declined' | 'revoked'

/** A grant's timestamps in each derived state (customers design §2.11), relative to `now`. */
function timesOf(shape: SupportGrantShape, now: Date) {
  const at = (hours: number) => new Date(now.getTime() + hours * HOUR_MS)
  switch (shape) {
    case 'pending':
      return { createdAt: at(-1) }
    case 'lapsed':
      return { createdAt: at(-25) }
    case 'active':
      return { createdAt: at(-2), approvedAt: at(-1), validUntil: at(23) }
    case 'expired':
      return { createdAt: at(-50), approvedAt: at(-49), validUntil: at(-1) }
    case 'declined':
      return { createdAt: at(-2), declinedAt: at(-1) }
    case 'revoked':
      return { createdAt: at(-3), approvedAt: at(-2), validUntil: at(22), revokedAt: at(-1) }
  }
}

/** The second platform admin's UserAccount id, created on first use. */
export async function otherPlatformAdminId(db: ExtendedPrismaClient): Promise<string> {
  const account = await db.userAccount.upsert({
    where: { keycloakSubject: OTHER_ADMIN.keycloakSubject },
    create: { ...OTHER_ADMIN, firstName: 'Jina', lastName: 'Podpora' },
    update: {},
    select: { id: true },
  })
  return account.id
}

/** A support grant written as the owner: test-platform-admin's at jih unless `granteeAccountId` / `centreId` say else. */
export async function createSupportGrant(
  db: ExtendedPrismaClient,
  shape: SupportGrantShape,
  options: { centreId?: string; granteeAccountId?: string; now?: Date } = {},
): Promise<string> {
  const centreId = options.centreId ?? CENTRE_IDS.jih
  const granteeAccountId = options.granteeAccountId ?? (await accountIdOf(db, 'test-platform-admin'))
  const grant = await inCentre(db, centreId, (tx) =>
    tx.supportGrant.create({
      data: {
        centreId,
        granteeAccountId,
        reason: 'Zákaznice hlásí chybu v kartě',
        ...timesOf(shape, options.now ?? new Date()),
      },
      select: { id: true },
    }),
  )
  return grant.id
}

/** Every support grant of the test run a batch does not hold (the view log names grants without a foreign key, so its rows stay). */
export async function deleteSupportGrants(db: ExtendedPrismaClient): Promise<void> {
  await db.supportGrant.deleteMany({ where: { importBatches: { none: {} } } })
}
