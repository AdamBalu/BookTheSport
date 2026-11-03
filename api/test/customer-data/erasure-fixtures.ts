import { INestApplication } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import { randomBytes, randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { BOOKING_PATH, BOOKINGS_PATH, CONFIRM_PATH, ORDERS_PATH, PRICE_PATH } from '../../src/booking/config'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import {
  BLOCK_PATH,
  CARD_PATH,
  CONTACT_PATH,
  CUSTOMER_PARAM,
  MERGE_PATH,
  NOTE_PARAM,
  NOTE_PATH,
  NOTES_PATH,
} from '../../src/customer-desk/config'
import { DocumentStore } from '../../src/documents/store/document-store'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { participate } from '../booking/check-in-fixtures'
import { cardBooking } from '../customer-desk/card-fixtures'
import { customerUrl, deskUrl, jihStaffId } from '../customer-desk/desk-fixtures'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { freeSlot, jihAt, ownerBooking } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { court, JIH } from '../utils/my-bookings.utils'
import { moneyRows } from './money-fixtures'
import { productRows } from './product-fixtures'

export { JIH }
export const SEVER = CENTRE_IDS.sever
export const SURVIVOR = PEOPLE_IDS.jihCustomer

/** Tuesday 10 November 2026, 10:00 at jih: the clock while the fixture books. */
const BOOKING_NOW = '2026-11-10T09:00:00.000Z'
/** Friday: every booking of the fixture has ended, so none is upcoming and their charges are past due. */
export const AFTER_THEM = '2026-11-13T09:00:00.000Z'
/** Thursday (never the seeded Wednesday closure). */
const D = '2026-11-12'

/** Values nothing else in the database holds, so a hit is a leftover. */
export const CANARY = {
  firstName: 'Kanárka',
  lastName: 'Zpěvavá',
  email: 'kanarka.zpevava@example.cz',
  phoneE164: '+420777123987',
  phoneRaw: '777 123 987',
  customerNumber: 'K-998877',
  dateOfBirth: '1987-03-14',
  note: 'Kanárkova živá poznámka',
  deletedNote: 'Kanárkova smazaná poznámka',
  blockReason: 'Kanárka nezaplatila a křičela',
  refundNote: 'Kanárkova poznámka k vrácení',
  attemptIpHash: 'kanarkova-adresa-otisk',
  importExternalId: 'K-KANARKA-77',
  importMethodLabel: 'Kanárkova platba',
  importReference: 'VS-KANARKA-77',
  duplicate: {
    firstName: 'Stehlíka',
    lastName: 'Pěnkavová',
    email: 'stehlika.penkavova@example.cz',
    phoneRaw: '608 765 432',
    phoneE164: '+420608765432',
    deletedNote: 'Stehlíkova smazaná poznámka',
  },
} as const

/** The folded form the search keys hold: every needle is compared in it, so a leftover key is found too. */
const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

export const needlesOf = (accountId: string): string[] => [
  CANARY.firstName,
  CANARY.lastName,
  CANARY.email,
  CANARY.phoneE164,
  CANARY.phoneRaw,
  CANARY.customerNumber,
  CANARY.dateOfBirth,
  CANARY.note,
  CANARY.deletedNote,
  CANARY.blockReason,
  CANARY.refundNote,
  CANARY.attemptIpHash,
  CANARY.duplicate.firstName,
  CANARY.duplicate.lastName,
  CANARY.duplicate.email,
  CANARY.duplicate.phoneRaw,
  CANARY.duplicate.phoneE164,
  CANARY.duplicate.deletedNote,
  accountId,
]

/**
 * Every ordinary table of the schema, from the catalog, so a table a later card adds is scanned with no change here. The
 * Prisma migrations table holds no customer's data.
 */
export const allTables = async (db: ExtendedPrismaClient): Promise<string[]> => {
  const rows = await db.$queryRaw<{ table: string }[]>`
    SELECT c.relname::text AS table FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations'
    ORDER BY c.relname`
  return rows.map((row) => row.table)
}

/**
 * A table's rows as text: those of `centreId`, and all of a table with no such column. Filtered here, because the owner
 * of a test database is a superuser and row level security does not bind it.
 */
const rowsOf = async (db: ExtendedPrismaClient, table: string, centreId: string): Promise<string[]> => {
  const rows = await db.$queryRawUnsafe<{ row: string }[]>(
    `SELECT to_jsonb(t)::text AS row FROM "${table}" t
     WHERE NOT (to_jsonb(t) ? 'centre_id') OR to_jsonb(t)->>'centre_id' = $1`,
    centreId,
  )
  return rows.map((row) => row.row)
}

/** The mirror's table: a login kept for another centre is the one row the scan may skip (design §2.4). */
const ACCOUNT_MIRROR = 'identity_user_account'

/** Each needle found in a table as `<table>: <needle>`, among the rows of `centreId` and the global ones. */
export async function scanForCanaries(
  db: ExtendedPrismaClient,
  centreId: string,
  needles: readonly string[],
  { keptAccountId }: { keptAccountId?: string } = {},
): Promise<string[]> {
  const hits = new Set<string>()
  for (const table of await allTables(db)) {
    for (const row of await rowsOf(db, table, centreId)) {
      if (table === ACCOUNT_MIRROR && (JSON.parse(row) as { id: string }).id === keptAccountId) continue
      const folded = fold(row)
      for (const needle of needles) if (folded.includes(fold(needle))) hits.add(`${table}: ${needle}`)
    }
  }
  return [...hits].sort()
}

/** Every row of every tenant table of a centre, as text, sorted: two equal snapshots mean byte-identical data. */
export async function centreSnapshot(db: ExtendedPrismaClient, centreId: string): Promise<Record<string, string[]>> {
  const rows = await db.$queryRaw<{ table: string }[]>`
    SELECT c.relname::text AS table FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity ORDER BY c.relname`
  const snapshot: Record<string, string[]> = {}
  for (const { table } of rows) snapshot[table] = (await rowsOf(db, table, centreId)).sort()
  return snapshot
}

/** How many rows of `table` the centre can see: the fixture must really fill what the scan reads. */
export const rowCount = async (db: ExtendedPrismaClient, centreId: string, table: string): Promise<number> =>
  (await rowsOf(db, table, centreId)).length

/** A step as a job runs it: its own CLS context and tenant transaction, no request. */
export const inTenant = <T>(
  app: INestApplication,
  centreId: string,
  fn: Parameters<TenantDb['run']>[1] extends (tx: infer Tx) => Promise<unknown> ? (tx: Tx) => Promise<T> : never,
): Promise<T> => app.get(ClsService).run(() => app.get(TenantDb).run(centreId, fn))

export interface RichProfile {
  accountId: string
  duplicateId: string
  /** A booking with a benefit card, its attendance in place. */
  benefitBookingId: string
  benefitOrderId: string
  /** One order, two courts. */
  multiCourtBookingIds: string[]
  multiCourtOrderId: string
  feeBookingId: string
  feeOrderId: string
  retainedStorageKey: string
  deletedStorageKey: string
  /** Bought by the survivor and by its duplicate. */
  voucherIds: string[]
}

const expectStatus = (res: request.Response, status: number): request.Response => {
  expect({ status: res.status, body: res.status === status ? null : (res.body as unknown) }).toEqual({
    status,
    body: null,
  })
  return res
}

/**
 * Holds and confirms one order through the api as test-customer; with `cards`, one benefit card on it. A taken hour
 * moves to the next whole hour its courts are free (`freeSlot`), so the hold never answers SLOT_TAKEN.
 */
async function bookAsCustomer(
  app: INestApplication,
  db: ExtendedPrismaClient,
  resources: readonly number[],
  at: string,
  providerId?: string,
) {
  const server = app.getHttpServer()
  const customer = getAuthHeader('test-customer')
  const asked = jihAt(D, at)
  const slot = await inCentre(db, JIH, (tx) =>
    freeSlot(tx, {
      centreId: JIH,
      resourceIds: resources.map(court),
      startsAt: asked,
      endsAt: new Date(asked.getTime() + 3_600_000),
      status: 'held',
      stepMinutes: 60,
    }),
  )
  const startsAt = slot.startsAt.toISOString()
  const held = expectStatus(
    await request(server)
      .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
      .set(customer)
      .send({ activityId: CATALOGUE_IDS.activities.squash, resourceIds: resources.map(court), startsAt, minutes: 60 }),
    201,
  ).body as { orderId: string; bookings: { id: string }[]; price: { fingerprint: string } }
  let benefitCards: object = {}
  if (providerId) {
    const priced = expectStatus(
      await request(server)
        .post(centreUrl('jih', `/${BOOKING_PATH}/${PRICE_PATH}`))
        .set(customer)
        .send({
          activityId: CATALOGUE_IDS.activities.squash,
          resourceId: court(resources[0] ?? 0),
          startsAt,
          minutes: 60,
          addOns: [],
          benefitCards: { providerId, cards: 1 },
        }),
      200,
    ).body as { benefit: { remainderMinor: number } }
    benefitCards = { benefitCards: { providerId, cards: 1, expectedRemainderMinor: priced.benefit.remainderMinor } }
  }
  expectStatus(
    await request(server)
      .post(centreUrl('jih', `/${BOOKINGS_PATH}/${ORDERS_PATH}/${held.orderId}/${CONFIRM_PATH}`))
      .set(customer)
      .send({
        remainder: 'pay_later',
        addOns: [],
        expectedFingerprint: held.price.fingerprint,
        acceptTermsVersion: null,
        ...benefitCards,
      }),
    200,
  )
  return { orderId: held.orderId, bookingIds: held.bookings.map((booking) => booking.id) }
}

/** The desk's writes on the customer and on a walk-in merged into it, through the routes that write them in production. */
async function deskWrites(app: INestApplication): Promise<string> {
  const server = app.getHttpServer()
  const reception = getAuthHeader('test-reception')
  const admin = getAuthHeader('test-centre-admin')
  const noteOn = async (customerId: string, text: string) =>
    (
      expectStatus(await request(server).post(customerUrl(NOTES_PATH, customerId)).set(reception).send({ text }), 201)
        .body as { id: string }
    ).id
  const duplicateId = (
    expectStatus(
      await request(server)
        .post(centreUrl('jih', `/${CUSTOMERS_TAG}/walk-in`))
        .set(reception)
        .send({
          firstName: CANARY.duplicate.firstName,
          lastName: CANARY.duplicate.lastName,
          phone: CANARY.duplicate.phoneRaw,
        }),
      201,
    ).body as { id: string }
  ).id
  expectStatus(
    await request(server)
      .patch(customerUrl(CONTACT_PATH, duplicateId))
      .set(reception)
      .send({ email: CANARY.duplicate.email }),
    200,
  )
  const duplicateNote = await noteOn(duplicateId, CANARY.duplicate.deletedNote)
  const deleteNote = (customerId: string, noteId: string) =>
    request(server)
      .delete(deskUrl(NOTE_PATH, { [CUSTOMER_PARAM]: customerId, [NOTE_PARAM]: noteId }))
      .set(admin)
  expectStatus(await deleteNote(duplicateId, duplicateNote), 204)
  expectStatus(await request(server).post(customerUrl(MERGE_PATH, SURVIVOR)).set(reception).send({ duplicateId }), 200)
  await noteOn(SURVIVOR, CANARY.note)
  expectStatus(await deleteNote(SURVIVOR, await noteOn(SURVIVOR, CANARY.deletedNote)), 204)
  expectStatus(await request(server).get(customerUrl(CARD_PATH, SURVIVOR)).set(reception), 200)
  expectStatus(
    await request(server).put(customerUrl(BLOCK_PATH, SURVIVOR)).set(admin).send({ reason: CANARY.blockReason }),
    200,
  )
  return duplicateId
}

interface OwnerRowsInput {
  accountId: string
  duplicateId: string
  benefitBookingId: string
  providerId: string
  fee: { orderId: string; bookingId: string }
}

/** What the import leaves on a profile (data-migration design §10.3): a batch, the profile's ref and a past payment. */
async function importRows(tx: OwnerTx, startedByAccountId: string): Promise<void> {
  const centreId = JIH
  const source = await tx.importSource.create({ data: { centreId, system: 'csv', label: 'erasure fixture' } })
  const grant = await tx.supportGrant.create({ data: { centreId, reason: 'erasure fixture' } })
  const batch = await tx.importBatch.create({
    data: {
      centreId,
      sourceId: source.id,
      startedByAccountId,
      supportGrantId: grant.id,
      cutoverAt: new Date(BOOKING_NOW),
    },
  })
  await tx.externalRef.create({
    data: {
      centreId,
      sourceId: source.id,
      lastBatchId: batch.id,
      entityType: 'customer_profile',
      externalId: CANARY.importExternalId,
      entityId: SURVIVOR,
      checksum: 'a'.repeat(64),
    },
  })
  await tx.importedPayment.create({
    data: {
      centreId,
      customerProfileId: SURVIVOR,
      importBatchId: batch.id,
      paidAt: new Date(BOOKING_NOW),
      amountMinor: 5_000,
      currency: 'CZK',
      methodLabel: CANARY.importMethodLabel,
      reference: CANARY.importReference,
    },
  })
}

/** What only the owner can plant here: rows whose own writers belong to other cards or to later states. */
async function ownerRows(
  app: INestApplication,
  db: ExtendedPrismaClient,
  { accountId, duplicateId, benefitBookingId, providerId, fee }: OwnerRowsInput,
): Promise<{ retainedStorageKey: string; deletedStorageKey: string; voucherIds: string[] }> {
  const staffId = await jihStaffId(db, 'test-reception')
  const store = app.get(DocumentStore, { strict: false })
  const documentIds = { retained: randomUUID(), deleted: randomUUID() }
  const keys = {
    retainedStorageKey: `${JIH}/${documentIds.retained}.pdf`,
    deletedStorageKey: `${JIH}/${documentIds.deleted}.pdf`,
  }
  await store.put(keys.retainedStorageKey, Buffer.from('retained'))
  await store.put(keys.deletedStorageKey, Buffer.from('deleted'))
  const importerId = await accountIdOf(db, 'test-platform-admin')
  const { voucherIds } = await inCentre(db, JIH, async (tx) => {
    const [self] = await tx.person.findMany({ where: { customerProfileId: SURVIVOR, relation: 'self' } })
    if (!self) throw new Error('The customer has no self person.')
    const kiosk = await tx.checkInKiosk.create({
      data: { centreId: JIH, tokenHash: randomBytes(32).toString('hex'), createdByStaffId: staffId, updatedBy: null },
    })
    const attendance = {
      centreId: JIH,
      personId: self.id,
      day: new Date(`${D}T00:00:00.000Z`),
      method: 'self_service' as const,
      checkedInAt: jihAt(D, '09:55'),
      kioskId: kiosk.id,
      updatedBy: accountId,
    }
    await tx.attendance.create({ data: { ...attendance, bookingId: benefitBookingId } })
    await tx.attendance.create({
      data: { ...attendance, method: 'imported', kioskId: null, bookingId: null, deletedAt: new Date(BOOKING_NOW) },
    })
    await tx.benefitCardUse.updateMany({ where: { providerId }, data: { updatedBy: accountId } })
    await tx.customerGroupMembership.updateMany({
      where: { customerProfileId: SURVIVOR },
      data: { updatedBy: accountId },
    })
    const watch = {
      centreId: JIH,
      customerProfileId: SURVIVOR,
      activityId: CATALOGUE_IDS.activities.squash,
      part: 'all_day' as const,
      updatedBy: accountId,
    }
    await tx.bookingWatch.create({ data: { ...watch, date: new Date('2026-11-20T00:00:00.000Z') } })
    await tx.bookingWatch.create({
      data: { ...watch, date: new Date('2026-11-21T00:00:00.000Z'), deletedAt: new Date(BOOKING_NOW) },
    })
    await tx.customerDuplicateDismissal.create({
      data: {
        centreId: JIH,
        profileAId: SURVIVOR,
        profileBId: PEOPLE_IDS.martinKratky,
        dismissedByStaffId: staffId,
      },
    })
    await tx.consentRecord.create({
      data: {
        centreId: JIH,
        customerProfileId: duplicateId,
        kind: 'marketing',
        granted: true,
        source: 'desk',
        givenAt: new Date(BOOKING_NOW),
      },
    })
    const document = {
      centreId: JIH,
      subjectProfileId: duplicateId,
      kind: 'receipt_pdf' as const,
      sensitivity: 'personal' as const,
      contentType: 'application/pdf',
      byteSize: 8,
      sha256: 'a'.repeat(64),
    }
    await tx.document.create({
      data: {
        ...document,
        id: documentIds.retained,
        storageKey: keys.retainedStorageKey,
        retainUntil: new Date('2036-12-31T00:00:00.000Z'),
      },
    })
    await tx.document.create({ data: { ...document, id: documentIds.deleted, storageKey: keys.deletedStorageKey } })
    await moneyRows(tx, { ...fee, profileId: SURVIVOR, staffId, updatedBy: accountId, note: CANARY.refundNote })
    await importRows(tx, importerId)
    return productRows(tx, {
      profileId: SURVIVOR,
      duplicateId,
      orderId: fee.orderId,
      staffId,
      attemptIpHash: CANARY.attemptIpHash,
    })
  })
  return { ...keys, voucherIds }
}

/** Sever's own profile of the same login, with history carrying the account: an erasure at jih must not touch a byte. */
async function severRows(db: ExtendedPrismaClient, accountId: string): Promise<void> {
  await inCentre(db, SEVER, async (tx) => {
    const { bookingId } = await ownerBooking(tx, {
      centreId: SEVER,
      profileId: PEOPLE_IDS.severCustomer,
      activityId: CATALOGUE_IDS.activities.severTennis,
      resourceId: CATALOGUE_IDS.resources.severCourt1,
      startsAt: new Date('2026-11-12T09:00:00.000Z'),
      endsAt: new Date('2026-11-12T10:00:00.000Z'),
      status: 'confirmed_unpaid',
    })
    await tx.booking.update({ where: { id: bookingId }, data: { updatedBy: accountId } })
    await tx.bookingEvent.create({
      data: { centreId: SEVER, bookingId, kind: 'created', actorKind: 'customer', actorAccountId: accountId },
    })
  })
}

/**
 * A profile with a row in every table §2.1 names, a merged walk-in duplicate with a person, an e-mail, a phone, a consent
 * and a soft-deleted note of its own, a fee, a benefit use, a multi-court order: the login's own bookings and the desk's
 * writes go through the routes that make them in production, so the scan reads what the code really leaves. The clock ends
 * on `AFTER_THEM`.
 */
export async function richProfile(app: INestApplication, db: ExtendedPrismaClient): Promise<RichProfile> {
  const accountId = await accountIdOf(db, 'test-customer')
  freezeDate(BOOKING_NOW)
  const providerId = await inCentre(db, JIH, async (tx) => {
    await tx.customerProfile.update({
      where: { id: SURVIVOR },
      data: {
        emailNormalized: CANARY.email,
        phoneE164: CANARY.phoneE164,
        phoneRaw: CANARY.phoneRaw,
        customerNumber: CANARY.customerNumber,
        updatedBy: accountId,
        preferredPickMode: 'calendar',
        trustedPayLater: true,
        lastActivityAt: new Date(BOOKING_NOW),
        importedLastVisitAt: new Date(BOOKING_NOW),
      },
    })
    await tx.person.updateMany({
      where: { customerProfileId: SURVIVOR },
      data: {
        firstName: CANARY.firstName,
        lastName: CANARY.lastName,
        dateOfBirth: new Date(`${CANARY.dateOfBirth}T00:00:00.000Z`),
        updatedBy: accountId,
      },
    })
    const provider = await tx.benefitProvider.findFirstOrThrow({
      where: { centreId: JIH, name: 'MultiSport' },
      select: { id: true },
    })
    await tx.benefitProvider.update({ where: { id: provider.id }, data: { enabled: true } })
    await tx.benefitCoverage.deleteMany({ where: { providerId: provider.id } })
    await tx.benefitCoverage.create({
      data: {
        centreId: JIH,
        providerId: provider.id,
        activityId: CATALOGUE_IDS.activities.squash,
        minutesPerCard: 30,
      },
    })
    return provider.id
  })
  const benefit = await bookAsCustomer(app, db, [1], '10:00', providerId)
  const multi = await bookAsCustomer(app, db, [2, 3], '12:00')
  const benefitBookingId = benefit.bookingIds[0] ?? ''
  const fee = await inCentre(db, JIH, async (tx) => {
    const booking = await cardBooking(tx, {
      profileId: SURVIVOR,
      startsAt: new Date('2026-11-01T17:00:00.000Z'),
      status: 'cancelled',
      fee: {
        kind: 'cancellation_fee',
        amountMinor: 15_000,
        dueMinor: 15_000,
        at: new Date('2026-11-01T09:00:00.000Z'),
      },
    })
    await participate(tx, booking.bookingId, SURVIVOR)
    return booking
  })
  const duplicateId = await deskWrites(app)
  const keys = await ownerRows(app, db, { accountId, duplicateId, benefitBookingId, providerId, fee })
  await severRows(db, accountId)
  freezeDate(AFTER_THEM)
  return {
    accountId,
    duplicateId,
    benefitBookingId,
    benefitOrderId: benefit.orderId,
    multiCourtBookingIds: multi.bookingIds,
    multiCourtOrderId: multi.orderId,
    feeBookingId: fee.bookingId,
    feeOrderId: fee.orderId,
    ...keys,
  }
}
