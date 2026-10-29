import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { inCentre } from './centre.utils'

/** The UserAccount id of a seeded identity: the `updatedBy` and audit actor of its writes. */
export async function accountIdOf(db: ExtendedPrismaClient, identity: TestUsername): Promise<string> {
  const account = await db.userAccount.findUniqueOrThrow({
    where: { keycloakSubject: TEST_IDENTITIES[identity].subject },
    select: { id: true },
  })
  return account.id
}

/** jih's audit entries in write order, as the assertions compare them. */
export const jihAuditEntries = (db: ExtendedPrismaClient) =>
  inCentre(db, CENTRE_IDS.jih, (tx) =>
    tx.auditLogEntry.findMany({
      orderBy: { id: 'asc' },
      select: {
        actorAccountId: true,
        actorKind: true,
        entityType: true,
        entityId: true,
        oldValues: true,
        newValues: true,
      },
    }),
  )

/** Binary bodies as Buffers (supertest only buffers text and JSON by default): `.buffer(true).parse(binary)`. */
export const binary = (res: request.Response, done: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => {
    done(null, Buffer.concat(chunks))
  })
}
