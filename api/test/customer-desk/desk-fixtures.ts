import { TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { CUSTOMER_PARAM } from '../../src/customer-desk/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { JIH } from './card-fixtures'

/** A customer-desk route (`config.ts` path) with its params filled, at a centre (jih by default). */
export const deskUrl = (path: string, params: Record<string, string | number>, slug = 'jih'): string =>
  centreUrl(
    slug,
    `/${CUSTOMERS_TAG}/${Object.entries(params).reduce(
      (filled, [param, value]) => filled.replace(`:${param}`, String(value)),
      path,
    )}`,
  )

/** `deskUrl` for the paths that take only the customer. */
export const customerUrl = (path: string, customerId: string, slug = 'jih'): string =>
  deskUrl(path, { [CUSTOMER_PARAM]: customerId }, slug)

/** jih's audit entries of one entity type, in write order, as the assertions compare them. */
export const deskAudit = (db: ExtendedPrismaClient, entityType: string) =>
  inCentre(db, JIH, (tx) =>
    tx.auditLogEntry.findMany({
      where: { entityType },
      orderBy: { id: 'asc' },
      select: { actorAccountId: true, entityId: true, oldValues: true, newValues: true },
    }),
  )

/** The StaffMember id of a seeded identity at jih. */
export const jihStaffId = async (db: ExtendedPrismaClient, username: TestUsername): Promise<string> =>
  (
    await db.staffMember.findFirstOrThrow({
      where: { centreId: JIH, userAccount: { keycloakSubject: TEST_IDENTITIES[username].subject } },
      select: { id: true },
    })
  ).id
