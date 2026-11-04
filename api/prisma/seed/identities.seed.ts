import { ConsentKind, ConsentSource, Language, StaffRole } from '../../generated/prisma'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CENTRE_IDS } from './centres.seed'
import { PEOPLE_IDS } from './people.ids'

type Tx = Parameters<Parameters<ExtendedPrismaClient['$transaction']>[0]>[0]

export type TestUsername =
  | 'test-customer'
  | 'test-claimer'
  | 'test-customer-trusted'
  | 'test-customer-limited'
  | 'test-customer-debt'
  | 'test-customer-watch'
  | 'test-customer-blocked'
  | 'test-customer-dup'
  | 'test-customer-erase'
  | 'test-reception'
  | 'test-reception-refund'
  | 'test-centre-admin'
  | 'test-invited-reception'
  | 'test-sever-admin'
  | 'test-sever-reception'
  | 'test-platform-admin'

interface TestIdentity {
  /** The fixed Keycloak user id in keycloak/realm-export.json, i.e. the token `sub`. */
  subject: string
  email: string
}

const identity = (username: TestUsername, subjectSuffix: string): TestIdentity => ({
  subject: `00000000-0000-4000-8000-000000000${subjectSuffix}`,
  email: `${username}@example.com`,
})

/** The realm's test users (password = username). Tests sign tokens for them; the seed links their database rows. */
export const TEST_IDENTITIES: Readonly<Record<TestUsername, TestIdentity>> = {
  'test-customer': identity('test-customer', '101'),
  'test-claimer': identity('test-claimer', '102'),
  'test-customer-trusted': identity('test-customer-trusted', '103'),
  'test-customer-limited': identity('test-customer-limited', '104'),
  'test-customer-debt': identity('test-customer-debt', '105'),
  'test-customer-watch': identity('test-customer-watch', '106'),
  'test-customer-blocked': identity('test-customer-blocked', '107'),
  'test-customer-dup': identity('test-customer-dup', '108'),
  'test-customer-erase': identity('test-customer-erase', '109'),
  'test-reception': identity('test-reception', '201'),
  'test-reception-refund': identity('test-reception-refund', '202'),
  'test-centre-admin': identity('test-centre-admin', '203'),
  'test-invited-reception': identity('test-invited-reception', '204'),
  'test-sever-admin': identity('test-sever-admin', '205'),
  'test-sever-reception': identity('test-sever-reception', '206'),
  'test-platform-admin': identity('test-platform-admin', '301'),
}

/** The login name as keycloak/realm-export.json holds it; GET /me re-syncs it from the token. */
const ACCOUNT_NAMES: Readonly<Record<TestUsername, { firstName: string; lastName: string }>> = {
  'test-customer': { firstName: 'Test', lastName: 'Customer' },
  'test-claimer': { firstName: 'Klára', lastName: 'Dvořáková' },
  'test-customer-trusted': { firstName: 'Jana', lastName: 'Dvořáková' },
  'test-customer-limited': { firstName: 'Tomáš', lastName: 'Pokorný' },
  'test-customer-debt': { firstName: 'Petr', lastName: 'Dlužník' },
  'test-customer-watch': { firstName: 'Lucie', lastName: 'Malá' },
  'test-customer-blocked': { firstName: 'Petr', lastName: 'Dvořák' },
  'test-customer-dup': { firstName: 'Tomas', lastName: 'Cerny' },
  'test-customer-erase': { firstName: 'Erika', lastName: 'Mazalová' },
  'test-reception': { firstName: 'Test', lastName: 'Reception' },
  'test-reception-refund': { firstName: 'Test', lastName: 'ReceptionRefund' },
  'test-centre-admin': { firstName: 'Test', lastName: 'CentreAdmin' },
  'test-invited-reception': { firstName: 'Test', lastName: 'InvitedReception' },
  'test-sever-admin': { firstName: 'Test', lastName: 'SeverAdmin' },
  'test-sever-reception': { firstName: 'Test', lastName: 'SeverReception' },
  'test-platform-admin': { firstName: 'Test', lastName: 'PlatformAdmin' },
}

/** Fixed instants, so a second run writes the same values. */
const SIGNED_IN_AT = new Date('2026-10-29T07:30:00.000Z')
const ACTIVATED_AT = new Date('2026-10-01T09:00:00.000Z')
const INVITED_AT = new Date('2026-10-28T10:00:00.000Z')
const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
/**
 * The pending invitation (test-invited-reception) must stay within the invitation lifespan, or the staff-role
 * reconciler revokes its `staff` (ADR-0035 draft). One hour before the start of today (UTC): every run on the same day
 * writes the same value, and it is never older than 25 hours.
 */
export const PENDING_INVITED_AT = new Date(Math.floor(Date.now() / DAY_MS) * DAY_MS - HOUR_MS)
const CONSENTED_AT = new Date('2026-10-01T09:05:00.000Z')
/** A staff member who accepted the invitation and has signed in. */
export const ACTIVE_STAFF_DATES = {
  invitationSentAt: INVITED_AT,
  activatedAt: ACTIVATED_AT,
  lastSignInAt: SIGNED_IN_AT,
} as const

interface StaffSeed {
  username: TestUsername
  role: StaffRole
  canRefund: boolean
  canExport: boolean
  invitationSentAt: Date | null
  activatedAt: Date | null
  lastSignInAt: Date | null
}

const JIH_STAFF: readonly StaffSeed[] = [
  {
    username: 'test-reception',
    role: StaffRole.reception,
    canRefund: false,
    canExport: false,
    invitationSentAt: INVITED_AT,
    activatedAt: ACTIVATED_AT,
    lastSignInAt: SIGNED_IN_AT,
  },
  {
    username: 'test-reception-refund',
    role: StaffRole.reception,
    canRefund: true,
    canExport: true,
    invitationSentAt: INVITED_AT,
    activatedAt: ACTIVATED_AT,
    lastSignInAt: SIGNED_IN_AT,
  },
  {
    username: 'test-centre-admin',
    role: StaffRole.centre_admin,
    canRefund: false,
    canExport: false,
    invitationSentAt: INVITED_AT,
    activatedAt: ACTIVATED_AT,
    lastSignInAt: SIGNED_IN_AT,
  },
  {
    username: 'test-invited-reception',
    role: StaffRole.reception,
    canRefund: false,
    canExport: false,
    invitationSentAt: PENDING_INVITED_AT,
    activatedAt: null,
    lastSignInAt: null,
  },
]

/**
 * centre-look (design §8): the sever admin, for cross-centre checks and the sever look; reception-calendar (design §10,
 * ADR draft F): the sever reception, for the calendar's cross-centre checks.
 */
const SEVER_STAFF: readonly StaffSeed[] = [
  {
    username: 'test-sever-admin',
    role: StaffRole.centre_admin,
    canRefund: false,
    canExport: false,
    invitationSentAt: INVITED_AT,
    activatedAt: ACTIVATED_AT,
    lastSignInAt: SIGNED_IN_AT,
  },
  {
    username: 'test-sever-reception',
    role: StaffRole.reception,
    canRefund: false,
    canExport: false,
    invitationSentAt: INVITED_AT,
    activatedAt: ACTIVATED_AT,
    lastSignInAt: SIGNED_IN_AT,
  },
]

export interface ProfileSeed {
  /** Fixed id: the upsert key, and stable for tests and fixtures. */
  id: string
  centreId: string
  username: TestUsername | null
  emailNormalized: string | null
  phoneE164: string | null
  phoneRaw: string | null
  language: Language
  person: { firstName: string; lastName: string }
  signUpConsents: boolean
}

/** test-customer signed up at a centre of its own (stena, the demo centres), as "Jana Nováková". */
export const testCustomerAt = (id: string, centreId: string): ProfileSeed => ({
  id,
  centreId,
  username: 'test-customer',
  emailNormalized: TEST_IDENTITIES['test-customer'].email,
  phoneE164: '+420604700101',
  phoneRaw: '+420 604 700 101',
  language: Language.cs,
  person: { firstName: 'Jana', lastName: 'Nováková' },
  signUpConsents: true,
})

/** A signed-up jih customer whose self person carries the account name. */
function bookingCustomer(id: string, username: TestUsername, phoneE164: string): ProfileSeed {
  return {
    id,
    centreId: CENTRE_IDS.jih,
    username,
    emailNormalized: TEST_IDENTITIES[username].email,
    phoneE164,
    phoneRaw: `${phoneE164.slice(0, 4)} ${phoneE164.slice(4, 7)} ${phoneE164.slice(7, 10)} ${phoneE164.slice(10)}`,
    language: Language.cs,
    person: ACCOUNT_NAMES[username],
    signUpConsents: true,
  }
}

const PROFILES: readonly ProfileSeed[] = [
  {
    id: PEOPLE_IDS.jihCustomer,
    centreId: CENTRE_IDS.jih,
    username: 'test-customer',
    emailNormalized: TEST_IDENTITIES['test-customer'].email,
    phoneE164: '+420604123456',
    phoneRaw: '+420 604 123 456',
    language: Language.cs,
    person: { firstName: 'Jana', lastName: 'Nováková' },
    signUpConsents: true,
  },
  {
    id: PEOPLE_IDS.severCustomer,
    centreId: CENTRE_IDS.sever,
    username: 'test-customer',
    emailNormalized: TEST_IDENTITIES['test-customer'].email,
    phoneE164: '+421905123456',
    phoneRaw: '+421 905 123 456',
    language: Language.en,
    person: { firstName: 'Jana', lastName: 'Novakova' },
    signUpConsents: true,
  },
  {
    // Walk-in: no account, no e-mail.
    id: PEOPLE_IDS.walkIn,
    centreId: CENTRE_IDS.jih,
    username: null,
    emailNormalized: null,
    phoneE164: '+420777123456',
    phoneRaw: '+420 777 123 456',
    language: Language.cs,
    person: { firstName: 'Petr', lastName: 'Novák' },
    signUpConsents: false,
  },
  {
    // ADR-0008 claim fixture: the desk profile test-claimer claims by verified e-mail; unlinked again on every run.
    id: PEOPLE_IDS.claimFixture,
    centreId: CENTRE_IDS.jih,
    username: null,
    emailNormalized: TEST_IDENTITIES['test-claimer'].email,
    phoneE164: null,
    phoneRaw: null,
    language: Language.cs,
    person: { firstName: 'Klára', lastName: 'Dvořáková' },
    signUpConsents: false,
  },
  // customer-booking design §10 (ADR draft G): the booking test customers. Their pay-later, limit and debt situations
  // are written by booking.seed.ts.
  bookingCustomer(PEOPLE_IDS.jihTrusted, 'test-customer-trusted', '+420604200103'),
  bookingCustomer(PEOPLE_IDS.jihLimited, 'test-customer-limited', '+420604200104'),
  bookingCustomer(PEOPLE_IDS.jihDebt, 'test-customer-debt', '+420604200105'),
  bookingCustomer(PEOPLE_IDS.jihWatch, 'test-customer-watch', '+420604200106'),
  // customers design §10.1 (ADR draft G): the block is at jih only (customers.seed.ts), so the sever profile shows it is
  // per centre; the duplicate shares its phone with the desk profile Tomáš Černý (customers.seed.ts).
  bookingCustomer(PEOPLE_IDS.jihBlocked, 'test-customer-blocked', '+420604200107'),
  {
    id: PEOPLE_IDS.severBlocked,
    centreId: CENTRE_IDS.sever,
    username: 'test-customer-blocked',
    emailNormalized: TEST_IDENTITIES['test-customer-blocked'].email,
    phoneE164: '+421905200107',
    phoneRaw: '+421 905 200 107',
    language: Language.en,
    person: ACCOUNT_NAMES['test-customer-blocked'],
    signUpConsents: true,
  },
  bookingCustomer(PEOPLE_IDS.jihDup, 'test-customer-dup', '+420731222333'),
  // customer-data-gdpr design §9 (ADR draft G): profiles at two centres, so deleting one keeps the login. The rest of her
  // story is written by customer-data.seed.ts.
  bookingCustomer(PEOPLE_IDS.jihErase, 'test-customer-erase', '+420604200109'),
  {
    id: PEOPLE_IDS.severErase,
    centreId: CENTRE_IDS.sever,
    username: 'test-customer-erase',
    emailNormalized: TEST_IDENTITIES['test-customer-erase'].email,
    phoneE164: '+421905200109',
    phoneRaw: '+421 905 200 109',
    language: Language.en,
    person: ACCOUNT_NAMES['test-customer-erase'],
    signUpConsents: true,
  },
  {
    // A desk profile without an account: the filler bookings of the booking seed.
    id: PEOPLE_IDS.martinKratky,
    centreId: CENTRE_IDS.jih,
    username: null,
    emailNormalized: null,
    phoneE164: '+420777200204',
    phoneRaw: '+420 777 200 204',
    language: Language.cs,
    person: { firstName: 'Martin', lastName: 'Krátký' },
    signUpConsents: false,
  },
]

const SIGN_UP_CONSENTS: readonly ConsentKind[] = [ConsentKind.terms, ConsentKind.privacy]

const inCentre = <T>(client: ExtendedPrismaClient, centreId: string, fn: (tx: Tx) => Promise<T>): Promise<T> =>
  client.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
    return fn(tx)
  })

/**
 * A rerun un-erases a seeded person (customer-data-gdpr design §9): the row becomes live again, and each seed writes its
 * contacts, name and rows back. It runs before the seed's own write, which the `customer_profile_anonymised` CHECK would
 * refuse on a row still anonymised. The `anon-…` number gets a new one from the sequence. Raw SQL, so it sets `updated_at`.
 */
export async function restoreErasedProfile(tx: Tx, profileId: string): Promise<void> {
  await tx.$executeRaw`
    UPDATE customer_profile
    SET anonymised_at = NULL, deleted_at = NULL, reminder_emails = true,
        customer_number = nextval('customer_number_seq')::text, updated_at = now() AT TIME ZONE 'UTC'
    WHERE id = ${profileId}::uuid AND anonymised_at IS NOT NULL`
}

export async function seedProfile(
  tx: Tx,
  profile: ProfileSeed,
  accountIds: Partial<Record<TestUsername, string>>,
): Promise<void> {
  const { id, centreId, username, person, signUpConsents, ...contact } = profile
  await restoreErasedProfile(tx, id)
  const data = { ...contact, userAccountId: username ? (accountIds[username] ?? null) : null }
  await tx.customerProfile.upsert({
    where: { centreId_id: { centreId, id } },
    create: { id, centreId, ...data },
    update: data,
  })
  const self = await tx.person.findFirst({ where: { customerProfileId: id, relation: 'self' }, select: { id: true } })
  if (self) {
    await tx.person.update({ where: { centreId_id: { centreId, id: self.id } }, data: person })
  } else {
    await tx.person.create({ data: { centreId, customerProfileId: id, ...person } })
  }
  // The consent log is append-only: seed it once, never rewrite it.
  if (signUpConsents && (await tx.consentRecord.count({ where: { customerProfileId: id } })) === 0) {
    await tx.consentRecord.createMany({
      data: SIGN_UP_CONSENTS.map((kind) => ({
        centreId,
        customerProfileId: id,
        kind,
        granted: true,
        source: ConsentSource.sign_up,
        termsVersion: 1,
        givenAt: CONSENTED_AT,
      })),
    })
  }
}

/**
 * A login's staff row at the transaction's centre. test-reception is staff at two centres, and an owner who is a superuser
 * bypasses row level security, so `app.centre_id` alone doesn't pick the row.
 */
export async function staffMemberHere(tx: Tx, username: TestUsername): Promise<{ id: string; userAccountId: string }> {
  const [here] = await tx.$queryRaw<{ centreId: string }[]>`SELECT current_setting('app.centre_id') AS "centreId"`
  return tx.staffMember.findFirstOrThrow({
    where: { centreId: here?.centreId ?? '', userAccount: { keycloakSubject: TEST_IDENTITIES[username].subject } },
    select: { id: true, userAccountId: true },
  })
}

/**
 * Idempotent test identities (design §4/§7): one UserAccount per realm test user, the jih and sever staff, and the customer
 * profiles. Runs as the schema owner after seedCentres (which enforces the ENV allowlist); tenant rows are written with
 * `app.centre_id` set, because FORCE row level security applies to the owner too (ADR-0010).
 */
export async function seedIdentities(client: ExtendedPrismaClient): Promise<void> {
  const accountIds = {} as Record<TestUsername, string>
  for (const [username, { subject, email }] of Object.entries(TEST_IDENTITIES) as [TestUsername, TestIdentity][]) {
    const data = { email, ...ACCOUNT_NAMES[username] }
    const account = await client.userAccount.upsert({
      where: { keycloakSubject: subject },
      create: { keycloakSubject: subject, ...data },
      // A login in erasure comes back too. A row already removed is created again; the Keycloak user is another matter.
      update: { ...data, erasureRequestedAt: null, erasedAt: null },
      select: { id: true },
    })
    accountIds[username] = account.id
  }
  for (const [centreId, staff] of [
    [CENTRE_IDS.jih, JIH_STAFF],
    [CENTRE_IDS.sever, SEVER_STAFF],
  ] as const) {
    await inCentre(client, centreId, async (tx) => {
      for (const { username, ...member } of staff) {
        const userAccountId = accountIds[username]
        const data = { ...member, deactivatedAt: null }
        await tx.staffMember.upsert({
          where: { centreId_userAccountId: { centreId, userAccountId } },
          create: { centreId, userAccountId, ...data },
          update: data,
        })
      }
    })
  }
  for (const profile of PROFILES) {
    await inCentre(client, profile.centreId, (tx) => seedProfile(tx, profile, accountIds))
  }
}
