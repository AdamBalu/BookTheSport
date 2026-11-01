import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { BOOKING_PATH, BOOKINGS_PATH, WATCHES_PATH } from '../../src/booking/config'
import { ME_TAG, PROFILE_PATH } from '../../src/customer/config'
import { ANONYMISE_PATH } from '../../src/customer-data/config'
import { ProfileErasureService } from '../../src/customer-data/erasure/profile-erasure.service'
import { MERGE_PATH, NOTES_PATH } from '../../src/customer-desk/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { deskProfile } from '../customer-desk/card-fixtures'
import { customerUrl } from '../customer-desk/desk-fixtures'
import { keycloakAdminFake } from '../mocks/keycloak-admin.mock'
import { readPgSmokeRun } from '../pg-db'
import { plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, JIH, squashAt } from '../utils/my-bookings.utils'

/** Tuesday 10 November 2026, 10:00 at jih. */
const NOW = '2026-11-10T09:00:00.000Z'
/** Thursday. */
const D = '2026-11-12'
const lockKey = (profileId: string) => `customer:${profileId}`

interface Answer {
  status: number
  body: { code?: string; details?: string[]; anonymisedAt?: string }
}

/**
 * Customer-data design §2.3, §5.5, §6 on the real PostgreSQL. An erasure takes the exclusive profile lock and then the row
 * lock a hold and a watch take. Each race is ordered deterministically: a holder transaction takes the lock first, the
 * racers are released only once PostgreSQL shows each of them waiting, so the order in the lock queue is the order
 * asserted. PGlite (one connection) cannot race.
 */
describe('Customer erasure concurrency on real PostgreSQL (§6)', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const answer = (test: request.Test): Promise<Answer> =>
    test.then((res) => ({ status: res.status, body: res.body as Answer['body'] }))
  const api = () => request(app.getHttpServer())
  const anonymise = (profileId: string, acceptDebt = false) =>
    answer(
      api().post(customerUrl(ANONYMISE_PATH, profileId)).set(getAuthHeader('test-centre-admin')).send({ acceptDebt }),
    )
  const hold = (identity: TestUsername, court: number) =>
    answer(
      api()
        .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
        .set(getAuthHeader(identity))
        .send(squashAt(court, D, '10:00')),
    )
  const watch = (identity: TestUsername) =>
    answer(
      api()
        .put(centreUrl('jih', `/${BOOKING_PATH}/${WATCHES_PATH}`))
        .set(getAuthHeader(identity))
        .send({ activityId: CATALOGUE_IDS.activities.squash, date: D, part: 'all_day' }),
    )
  const addNote = (profileId: string) =>
    answer(
      api()
        .post(customerUrl(NOTES_PATH, profileId))
        .set(getAuthHeader('test-reception'))
        .send({ text: 'Závodící poznámka' }),
    )
  const merge = (survivorId: string, duplicateId: string) =>
    answer(api().post(customerUrl(MERGE_PATH, survivorId)).set(getAuthHeader('test-reception')).send({ duplicateId }))
  const fresh = () => onJih((tx) => deskProfile(tx, { firstName: 'Závodník', lastName: 'Rychlý', phoneE164: null }))
  const anonymisedAtOf = async (profileId: string) =>
    (
      await onJih((tx) =>
        tx.customerProfile.findUniqueOrThrow({ where: { id: profileId }, select: { anonymisedAt: true } }),
      )
    ).anonymisedAt
  const erasureEntries = (entityId: string) =>
    onJih((tx) => tx.auditLogEntry.count({ where: { entityType: 'CustomerErasure', entityId } }))

  /** Sessions of this database waiting for a lock, of any kind: an advisory one or a row's. */
  const waiting = async (): Promise<number> => {
    const [row] = await db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`
    return row?.n ?? 0
  }
  const untilWaiting = async (n: number): Promise<void> => {
    for (let i = 0; i < 400; i++) {
      if ((await waiting()) >= n) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error(`Expected ${String(n)} sessions waiting for a lock.`)
  }

  /** A transaction holding `take`'s lock until `release()`; `held` resolves once it has it. */
  const holding = (take: (tx: OwnerTx) => Promise<unknown>) => {
    let release: () => void = () => undefined
    const released = new Promise<void>((resolve) => (release = resolve))
    let ready: () => void = () => undefined
    const held = new Promise<void>((resolve) => (ready = resolve))
    const done = db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.centre_id', ${JIH}, true)`
        await take(tx)
        ready()
        await released
      },
      { timeout: 30_000 },
    )
    return { held, release, done }
  }
  /** The row lock `BookingsService.hold`, `WatchesService.save` and the erasure take. */
  const holdRow = (profileId: string) =>
    holding((tx) => tx.$queryRaw`SELECT id FROM customer_profile WHERE id = ${profileId}::uuid FOR UPDATE`)
  /** The exclusive profile lock a merge and the erasure take. */
  const holdProfile = (profileId: string) =>
    holding((tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey(profileId)}, 0))`)

  /** Starts `first`, then `second` once `first` waits; both finish after the holder lets go. */
  const race = async <A, B>(
    holder: ReturnType<typeof holding>,
    first: () => Promise<A>,
    second: () => Promise<B>,
  ): Promise<[A, B]> => {
    await holder.held
    const base = await waiting()
    const a = first()
    await untilWaiting(base + 1)
    const b = second()
    await untilWaiting(base + 2)
    holder.release()
    await holder.done
    return Promise.all([a, b])
  }

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    await app.listen(0, '127.0.0.1')
    freezeDate(NOW)
  })

  afterAll(async () => {
    await app.close()
  })

  describe('hold ∥ erase (§2.3 step 2)', () => {
    it('"delete everywhere": a balance that commits first refuses under the lock, though the check before it passed', async () => {
      const profileId = await fresh()
      const holder = holding(async (tx) => {
        await tx.$queryRaw`SELECT id FROM customer_profile WHERE id = ${profileId}::uuid FOR UPDATE`
        await plantCredit(tx, profileId, 40_000, new Date(NOW))
      })
      await holder.held
      const base = await waiting()
      const erasing = app
        .get(TenantDb, { strict: false })
        .run(JIH, (tx) =>
          app
            .get(ProfileErasureService, { strict: false })
            .erase(tx, profileId, { kind: 'everywhere', recheck: true }, new Date(NOW)),
        )
        .catch((err: unknown) => err)
      await untilWaiting(base + 1)
      holder.release()
      await holder.done

      expect(await erasing).toMatchObject({ code: 'ERASURE_BLOCKED' })
      expect(await anonymisedAtOf(profileId)).toBeNull()
    })

    it('a hold that commits first counts as a blocker: the erasure refuses and the profile stays', async () => {
      const profileId = PEOPLE_IDS.jihTrusted
      const [held, erased] = await race(
        holdRow(profileId),
        () => hold('test-customer-trusted', 1),
        () => anonymise(profileId),
      )
      expect(held.status).toBe(201)
      expect({ status: erased.status, code: erased.body.code, blocker: erased.body.details?.[1] }).toEqual({
        status: 409,
        code: 'ERASURE_BLOCKED',
        blocker: 'upcoming_booking',
      })
      expect(await anonymisedAtOf(profileId)).toBeNull()
    })

    it('a hold that waits behind the erasure finds the profile anonymised: 404 and no booking', async () => {
      const profileId = PEOPLE_IDS.jihWatch
      const [erased, held] = await race(
        holdRow(profileId),
        () => anonymise(profileId),
        () => hold('test-customer-watch', 2),
      )
      expect(erased.status).toBe(200)
      expect({ status: held.status, code: held.body.code }).toEqual({ status: 404, code: 'PROFILE_NOT_FOUND' })
      expect(await onJih((tx) => tx.booking.count({ where: { bookerProfileId: profileId } }))).toBe(0)
    })
  })

  describe('watch ∥ erase', () => {
    it('a watch that waits behind the erasure finds the profile anonymised: 404 and no row', async () => {
      const profileId = PEOPLE_IDS.jihLimited
      const [erased, watched] = await race(
        holdRow(profileId),
        () => anonymise(profileId),
        () => watch('test-customer-limited'),
      )
      expect(erased.status).toBe(200)
      expect({ status: watched.status, code: watched.body.code }).toEqual({ status: 404, code: 'PROFILE_NOT_FOUND' })
      const [row] = await onJih(
        (tx) =>
          tx.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM booking_watch WHERE customer_profile_id = ${profileId}::uuid`,
      )
      expect(row?.n).toBe(0)
    })
  })

  describe('two erasures', () => {
    it('both answer the same instant; the second is a no-op with no second entry', async () => {
      const profileId = await fresh()
      const [first, second] = await race(
        holdProfile(profileId),
        () => anonymise(profileId),
        () => anonymise(profileId),
      )
      expect({ first: first.status, second: second.status }).toEqual({ first: 200, second: 200 })
      expect(second.body.anonymisedAt).toBe(first.body.anonymisedAt)
      expect(await erasureEntries(profileId)).toBe(1)
    })
  })

  describe('merge ∥ erase', () => {
    it('a merge that commits first: the erasure takes the duplicate it could not have seen before', async () => {
      const survivor = await fresh()
      const duplicate = await fresh()
      const [merged, erased] = await race(
        holdProfile(survivor),
        () => merge(survivor, duplicate),
        () => anonymise(survivor),
      )
      expect({ merged: merged.status, erased: erased.status }).toEqual({ merged: 200, erased: 200 })
      expect(await anonymisedAtOf(duplicate)).not.toBeNull()
      expect(await erasureEntries(duplicate)).toBe(1)
    })

    it('an erasure that commits first: the merge answers 409 and nothing moves', async () => {
      const survivor = await fresh()
      const duplicate = await fresh()
      const [erased, merged] = await race(
        holdProfile(survivor),
        () => anonymise(survivor),
        () => merge(survivor, duplicate),
      )
      expect(erased.status).toBe(200)
      expect({ status: merged.status, code: merged.body.code }).toEqual({ status: 409, code: 'CUSTOMER_ANONYMISED' })
      expect(await anonymisedAtOf(duplicate)).toBeNull()
    })

    it('an erasure naming a duplicate merged while it waited answers 409 with the survivor', async () => {
      const survivor = await fresh()
      const duplicate = await fresh()
      const [merged, erased] = await race(
        holdProfile(duplicate),
        () => merge(survivor, duplicate),
        () => anonymise(duplicate),
      )
      expect(merged.status).toBe(200)
      expect({ status: erased.status, code: erased.body.code, details: erased.body.details }).toEqual({
        status: 409,
        code: 'CUSTOMER_MERGED',
        details: [survivor],
      })
      expect(await anonymisedAtOf(duplicate)).toBeNull()
    })
  })

  describe('desk write ∥ erase', () => {
    it('a note that waits behind the erasure answers 409 CUSTOMER_ANONYMISED', async () => {
      const profileId = await fresh()
      const [erased, note] = await race(
        holdProfile(profileId),
        () => anonymise(profileId),
        () => addNote(profileId),
      )
      expect(erased.status).toBe(200)
      expect({ status: note.status, code: note.body.code }).toEqual({ status: 409, code: 'CUSTOMER_ANONYMISED' })
    })

    it('a note that commits first is deleted with the rest', async () => {
      const profileId = await fresh()
      const holder = holding(
        (tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${lockKey(profileId)}, 0))`,
      )
      await holder.held
      // A shared holder lets the note through and keeps the erasure queued behind it.
      expect((await addNote(profileId)).status).toBe(201)
      const base = await waiting()
      const erased = anonymise(profileId)
      await untilWaiting(base + 1)
      holder.release()
      await holder.done
      expect((await erased).status).toBe(200)
      const [row] = await onJih(
        (tx) =>
          tx.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM customer_note WHERE customer_profile_id = ${profileId}::uuid`,
      )
      expect(row?.n).toBe(0)
    })
  })

  // Review Focus 3, at once rather than in a row: whichever waits on the account's row finds the request and joins it.
  it('two presses of "Smazat" together: both answer, one entry, and the login goes once', async () => {
    const subject = randomUUID()
    const email = `dvakrat.${subject}@example.cz`
    keycloakAdminFake.addUser({ id: subject, email, emailVerified: true })
    const token = getAuthHeader('test-customer', { subject, email })
    await api()
      .post(centreUrl('jih', `/${ME_TAG}/${PROFILE_PATH}`))
      .set(token)
      .send({
        firstName: 'Dvakrát',
        lastName: 'Klikající',
        phone: null,
        language: 'cs',
        acceptTerms: true,
        marketingConsent: false,
      })
      .expect(201)
    const { id: accountId } = await db.userAccount.findUniqueOrThrow({ where: { keycloakSubject: subject } })
    const { id: profileId } = await onJih((tx) =>
      tx.customerProfile.findFirstOrThrow({ where: { centreId: JIH, userAccountId: accountId } }),
    )
    const press = () =>
      answer(
        api()
          .delete(centreUrl('jih', `/${ME_TAG}/${PROFILE_PATH}`))
          .set(token),
      )
    const answers = await Promise.all([press(), press()])
    expect(answers.map(({ status }) => status)).toEqual([200, 200])
    expect(await erasureEntries(profileId)).toBe(1)
    expect(keycloakAdminFake.users.has(subject)).toBe(false)
    expect(await db.userAccount.findUniqueOrThrow({ where: { id: accountId } })).toMatchObject({
      email: `deleted+${accountId}@invalid`,
      erasedAt: expect.any(Date) as Date,
    })
  })
})
