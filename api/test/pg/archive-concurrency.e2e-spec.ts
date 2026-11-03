import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { BOOKINGS_PATH } from '../../src/booking/config'
import { addDays, LocalDate, todayIn } from '../../src/catalogue/availability/local-time'
import { ACTIVITIES_PATH, ARCHIVE_PATH, CATALOGUE_TAG, RESOURCES_PATH } from '../../src/catalogue/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, PRAGUE } from '../utils/booking.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const ACT = CATALOGUE_IDS.activities
/** The seed's courts (prisma/seed/catalogue.seed.ts): squash Kurt 2 and padel's first court. */
const SQUASH_COURT = 'ca7a0000-0000-4000-8000-000000020002'
const PADEL_COURT = 'ca7a0000-0000-4000-8000-000000020011'
const POLL_MS = 20

/**
 * Archiving an activity or a court against a booking written at the same time, on the real PostgreSQL: the booking
 * holds the activity and court rows `FOR SHARE` before it reads `archivedAt`, the archive locks the row `FOR UPDATE`
 * before it counts the upcoming bookings. Exactly one wins: the archive (the booking then reads the row archived, 409
 * CATALOGUE_ITEM_ARCHIVED) or the booking (the archive then counts it, 409 CATALOGUE_ITEM_HAS_BOOKINGS).
 *
 * The interleaving is forced: a third connection holds the row `FOR NO KEY UPDATE`, which stops the archive's own
 * write (and, with the locks, its count and the booking's read) but not a plain read. Without the locks the archive
 * counts nothing, waits at its write, the booking reads the row live and commits, and both win.
 */
describe('Archive against a concurrent booking on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient
  const subject = randomUUID()
  let day: LocalDate

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    const account = await db.userAccount.create({
      data: { keycloakSubject: subject, email: 'archive-racer@example.com', firstName: 'Archive', lastName: 'Racer' },
    })
    await inCentre(db, JIH, async (tx) => {
      const profile = await tx.customerProfile.create({
        data: { centreId: JIH, userAccountId: account.id, language: 'cs', trustedPayLater: true },
      })
      await tx.person.create({
        data: { centreId: JIH, customerProfileId: profile.id, firstName: 'Archive', lastName: 'Racer' },
      })
    })
    // A day with no opening exception: picked by its properties, not by a fixed offset.
    day = addDays(todayIn(PRAGUE), 2)
    for (;;) {
      const date = new Date(`${day}T00:00:00.000Z`)
      const exceptions = await inCentre(db, JIH, (tx) =>
        tx.openingException.count({
          where: { centreId: JIH, deletedAt: null, dateFrom: { lte: date }, dateTo: { gte: date } },
        }),
      )
      if (exceptions === 0) break
      day = addDays(day, 1)
    }
  })

  afterAll(async () => {
    await app.close()
  })

  const hold = (activityId: string, resourceId: string) =>
    request(app.getHttpServer())
      .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
      .set(getAuthHeader('test-customer', { subject }))
      .send({ activityId, resourceIds: [resourceId], startsAt: jihAt(day, '15:00').toISOString(), minutes: 60 })

  const archive = (path: string) =>
    request(app.getHttpServer()).post(centreUrl('jih', path)).set(getAuthHeader('test-centre-admin'))

  /** Backends of this database waiting for a lock. */
  const waiting = async (): Promise<number> => {
    const [row] = await db.$queryRaw<{ n: number }[]>`
      SELECT count(DISTINCT l.pid)::int AS n FROM pg_locks l
      WHERE NOT l.granted AND l.pid IN (SELECT pid FROM pg_stat_activity WHERE datname = current_database())`
    return row?.n ?? 0
  }
  const until = async (done: () => Promise<boolean>): Promise<void> => {
    const deadline = Date.now() + 10_000
    while (!(await done())) {
      if (Date.now() > deadline) throw new Error('The archive or the booking never reached its lock.')
      await new Promise((resolve) => setTimeout(resolve, POLL_MS))
    }
  }

  /**
   * Holds `table`'s row `FOR NO KEY UPDATE` on its own connection; the archive starts and reaches a lock, then the
   * booking starts and either finishes or waits too; the row is let go and both answers come back.
   */
  async function race(
    table: 'catalogue_activity' | 'catalogue_resource',
    id: string,
    archivePath: string,
    booking: () => request.Test,
  ) {
    let release: () => void = () => undefined
    const released = new Promise<void>((resolve) => (release = resolve))
    let locked: () => void = () => undefined
    const isLocked = new Promise<void>((resolve) => (locked = resolve))
    const blocker = db.$transaction(
      async (tx) => {
        if (table === 'catalogue_activity')
          await tx.$queryRaw`SELECT id FROM catalogue_activity WHERE id = ${id}::uuid FOR NO KEY UPDATE`
        else await tx.$queryRaw`SELECT id FROM catalogue_resource WHERE id = ${id}::uuid FOR NO KEY UPDATE`
        locked()
        await released
      },
      { timeout: 20_000 },
    )
    await isLocked
    const archived = archive(archivePath).then((res) => res)
    await until(async () => (await waiting()) >= 1)
    let bookingDone = false
    const booked = booking().then((res) => {
      bookingDone = true
      return res
    })
    await until(async () => bookingDone || (await waiting()) >= 2)
    release()
    await blocker
    return { archive: await archived, booking: await booked }
  }

  const expectOneWinner = (res: { archive: request.Response; booking: request.Response }) => {
    const archiveWon = res.archive.status === 200
    const bookingWon = res.booking.status === 201
    expect({
      winners: Number(archiveWon) + Number(bookingWon),
      archive: res.archive.status,
      booking: res.booking.status,
    }).toMatchObject({ winners: 1 })
    if (archiveWon) expect(res.booking.body).toMatchObject({ statusCode: 409, code: 'CATALOGUE_ITEM_ARCHIVED' })
    else
      expect(res.archive.body).toMatchObject({ statusCode: 409, code: 'CATALOGUE_ITEM_HAS_BOOKINGS', details: ['1'] })
  }

  it('a court archived while a hold of it is written: exactly one of the two wins', async () => {
    const res = await race(
      'catalogue_resource',
      SQUASH_COURT,
      `/${CATALOGUE_TAG}/${RESOURCES_PATH}/${SQUASH_COURT}/${ARCHIVE_PATH}`,
      () => hold(ACT.squash, SQUASH_COURT),
    )
    expectOneWinner(res)
  })

  it('an activity archived while a hold of it is written: exactly one of the two wins', async () => {
    const res = await race(
      'catalogue_activity',
      ACT.padel,
      `/${CATALOGUE_TAG}/${ACTIVITIES_PATH}/${ACT.padel}/${ARCHIVE_PATH}`,
      () => hold(ACT.padel, PADEL_COURT),
    )
    expectOneWinner(res)
  })
})
