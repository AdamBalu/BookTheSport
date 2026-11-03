import { DataAccessKind, Prisma } from '../../../generated/prisma'
import { toLocalDate } from '../../catalogue/availability/local-time'
import { PersonalDataInput, TenantTx } from '../personal-data.port'

type AccessActor = 'staff' | 'support' | 'you'

/**
 * Who looked, as a category (design §2.5): the person gets the dates and purposes, never an employee's identity. A null
 * actor on an export is the customer's own copy; a staff member's erased account also clears its actor, and then reads
 * as the same.
 */
function accessActor(row: {
  actorAccountId: string | null
  supportGrantId: string | null
  kind: DataAccessKind
}): AccessActor {
  if (row.supportGrantId !== null) return 'support'
  return row.kind === DataAccessKind.export && row.actorAccountId === null ? 'you' : 'staff'
}

const localDateOrNull = (value: Date | null): string | null => (value === null ? null : toLocalDate(value))

/**
 * The customer step's part of the copy (customer-data-gdpr design §2.5, §7.1): the profiles with their merged duplicates,
 * the people, consents, group memberships, notes with the block reason (architect's call 3: data about the person),
 * document metadata (the bytes are read outside the database step) and who looked. No staff identity: no author, no
 * grantor, no `updatedBy`. `deletedAt: Prisma.skip` keeps soft-deleted notes in (design §5.3, §13.4).
 */
export async function exportCustomerData(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, unknown[]>> {
  const customerProfileId = { in: [...input.profileIds] }
  const profiles = await tx.customerProfile.findMany({
    where: { id: customerProfileId },
    select: {
      id: true,
      customerNumber: true,
      emailNormalized: true,
      phoneE164: true,
      phoneRaw: true,
      language: true,
      trustedPayLater: true,
      bookingLimitLiftedAt: true,
      preferredPickMode: true,
      reminderEmails: true,
      mergedIntoId: true,
      mergedAt: true,
      blockedAt: true,
      blockReason: true,
      lastActivityAt: true,
      importedLastVisitAt: true,
      createdAt: true,
    },
  })
  const survivorFirst = input.profileIds.flatMap((id) => profiles.filter((profile) => profile.id === id))
  const people = await tx.person.findMany({
    where: { customerProfileId },
    select: {
      id: true,
      customerProfileId: true,
      relation: true,
      firstName: true,
      lastName: true,
      dateOfBirth: true,
      createdAt: true,
      deletedAt: true,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const consents = await tx.consentRecord.findMany({
    where: { customerProfileId },
    select: { customerProfileId: true, kind: true, granted: true, source: true, termsVersion: true, givenAt: true },
    orderBy: [{ givenAt: 'asc' }, { id: 'asc' }],
  })
  const groupMemberships = await tx.customerGroupMembership.findMany({
    where: { customerProfileId },
    select: {
      customerProfileId: true,
      source: true,
      validFrom: true,
      validUntil: true,
      revokedAt: true,
      createdAt: true,
      group: { select: { name: true } },
    },
    orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
  })
  const notes = await tx.customerNote.findMany({
    where: { customerProfileId, deletedAt: Prisma.skip },
    select: { customerProfileId: true, text: true, createdAt: true, deletedAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const documents = await tx.document.findMany({
    where: { subjectProfileId: customerProfileId },
    select: {
      id: true,
      subjectProfileId: true,
      kind: true,
      contentType: true,
      byteSize: true,
      sha256: true,
      retainUntil: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const accessLog = await tx.personalDataAccess.findMany({
    where: { customerProfileId },
    select: { kind: true, createdAt: true, actorAccountId: true, supportGrantId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })

  return {
    profiles: survivorFirst.map(({ emailNormalized, ...profile }) => ({ ...profile, email: emailNormalized })),
    people: people.map(({ dateOfBirth, ...person }) => ({ ...person, dateOfBirth: localDateOrNull(dateOfBirth) })),
    consents,
    groupMemberships: groupMemberships.map(({ group, validFrom, validUntil, ...membership }) => ({
      ...membership,
      groupName: group.name,
      validFrom: toLocalDate(validFrom),
      validUntil: localDateOrNull(validUntil),
    })),
    notes,
    documents: documents.map(({ retainUntil, ...document }) => ({
      ...document,
      retainUntil: localDateOrNull(retainUntil),
    })),
    accessLog: accessLog.map((row) => ({ at: row.createdAt, kind: row.kind, actor: accessActor(row) })),
  }
}
