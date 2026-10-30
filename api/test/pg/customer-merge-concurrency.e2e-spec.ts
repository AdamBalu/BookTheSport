import { INestApplication } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import { randomBytes, randomUUID } from 'node:crypto'
import request from 'supertest'

import { CUSTOMERS_TAG, ME_TAG, PROFILE_PATH } from '../../src/customer/config'
import { CustomerProfileLock } from '../../src/customer/profile-lock'
import { CUSTOMER_PARAM, MERGE_PATH } from '../../src/customer-desk/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createCardTestApp, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { readPgSmokeRun } from '../pg-db'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'

const ROUNDS = 3
const MERGED = 'This customer was merged into another profile.'
const mergeUrl = (survivorId: string) =>
  centreUrl('jih', `/${CUSTOMERS_TAG}/${MERGE_PATH.replace(`:${CUSTOMER_PARAM}`, survivorId)}`)
const lockKey = (profileId: string) => `customer:${profileId}`

let phoneSeq = 0
const freshPhone = () => `+42060041${String(++phoneSeq).padStart(4, '0')}`

/**
 * Customers design §6.1 on the real PostgreSQL (T6): the merge locks both profiles exclusively in sorted order, every
 * desk write and the ADR-0008 claim take the shared lock first. Each race is ordered deterministically: a holder
 * transaction takes the duplicate's lock, the racers are released only once PostgreSQL shows each of them waiting
 * (`pg_locks`), so the order in the lock queue is the order asserted. PGlite (one connection) cannot race; its specs
 * assert the lock calls only.
 */
describe('Customer merge concurrency on real PostgreSQL (§6.1)', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient
  let receptionStaffId: string
  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    const reception = await accountIdOf(db, 'test-reception')
    receptionStaffId = (
      await onJih((tx) => tx.staffMember.findFirstOrThrow({ where: { centreId: JIH, userAccountId: reception } }))
    ).id
  })

  afterAll(async () => {
    await app.close()
  })

  const merge = (survivorId: string, duplicateId: string) =>
    request(app.getHttpServer())
      .post(mergeUrl(survivorId))
      .set(getAuthHeader('test-reception'))
      .send({ duplicateId })
      .then((res) => ({ status: res.status, body: res.body as { code?: string; details?: string[] } }))

  /** Two desk profiles sharing a fresh phone, the duplicate with a fresh e-mail. */
  const deskPair = () =>
    onJih(async (tx) => {
      const phoneE164 = freshPhone()
      const survivor = await deskProfile(tx, { firstName: 'Tomáš', lastName: 'Černý', phoneE164 })
      const duplicate = await deskProfile(tx, { firstName: 'Tomas', lastName: 'Cerny', phoneE164 })
      const email = `merge-race-${randomBytes(4).toString('hex')}@example.cz`
      await tx.customerProfile.update({ where: { id: duplicate }, data: { emailNormalized: email } })
      return { survivor, duplicate, email }
    })

  /** Advisory lock requests of this database that PostgreSQL has queued, not granted. */
  const waiting = async (): Promise<number> => {
    const [row] = await db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_locks
      WHERE locktype = 'advisory' AND NOT granted
        AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`
    return row?.n ?? 0
  }
  const untilWaiting = async (n: number): Promise<void> => {
    for (let i = 0; i < 400; i++) {
      if ((await waiting()) >= n) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error(`Expected ${String(n)} queued advisory lock requests.`)
  }

  /** A transaction holding the exclusive profile lock until `release()`; `held` resolves once it has it. */
  const holdExclusive = (profileId: string) => {
    let release: () => void = () => undefined
    const released = new Promise<void>((resolve) => (release = resolve))
    let ready: () => void = () => undefined
    const held = new Promise<void>((resolve) => (ready = resolve))
    const done = db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey(profileId)}, 0))`
        ready()
        await released
      },
      { timeout: 30_000 },
    )
    return { held, release, done }
  }

  /**
   * A desk write as T5's note add does it (§8.3): the shared lock and the live re-read first, then the row. `before`
   * runs after the lock is granted and before the commit.
   */
  const addNote = (profileId: string, before: () => Promise<void> = () => Promise.resolve()) =>
    app.get(ClsService).run(() =>
      app.get(TenantDb).run(JIH, async (tx) => {
        await app.get(CustomerProfileLock).share(tx, profileId)
        const note = await tx.customerNote.create({
          data: { centreId: JIH, customerProfileId: profileId, authorStaffId: receptionStaffId, text: 'Závod' },
          select: { id: true },
        })
        await before()
        return note.id
      }),
    )

  it('two crossed merges never deadlock: one 200, the other 409 CUSTOMER_MERGED', async () => {
    for (let round = 0; round < ROUNDS * 2; round++) {
      const { survivor: a, duplicate: b } = await deskPair()
      // Odd rounds race freely; even rounds queue both behind a holder of the first lock either takes.
      const holder = round % 2 === 0 ? holdExclusive([a, b].sort()[0] ?? a) : null
      await holder?.held
      const results = Promise.all([merge(a, b), merge(b, a)])
      if (holder) {
        await untilWaiting(2)
        holder.release()
        await holder.done
      }
      const [ab, ba] = await results
      const winner = ab.status === 200 ? { survivor: a, duplicate: b } : { survivor: b, duplicate: a }
      expect([ab, ba].map((res) => res.status).sort()).toEqual([200, 409])
      expect((ab.status === 409 ? ab : ba).body).toEqual({
        statusCode: 409,
        code: 'CUSTOMER_MERGED',
        message: MERGED,
        details: [winner.survivor],
      })
      const rows = await onJih((tx) =>
        tx.customerProfile.findMany({ where: { id: { in: [a, b] } }, select: { id: true, mergedIntoId: true } }),
      )
      expect(new Map(rows.map((row) => [row.id, row.mergedIntoId]))).toEqual(
        new Map([
          [winner.survivor, null],
          [winner.duplicate, winner.survivor],
        ]),
      )
    }
  })

  it('a desk write that holds its shared lock first lands before the merge, which then moves it', async () => {
    const { survivor, duplicate } = await deskPair()
    let release: () => void = () => undefined
    const released = new Promise<void>((resolve) => (release = resolve))
    let locked: () => void = () => undefined
    const hasLock = new Promise<void>((resolve) => (locked = resolve))
    const note = addNote(duplicate, async () => {
      locked()
      await released
    })
    await hasLock
    const merged = merge(survivor, duplicate)
    await untilWaiting(1)
    release()
    const noteId = await note
    const res = await merged
    expect(res.status).toBe(200)
    expect((res.body as { moved?: { notes?: number } }).moved?.notes).toBe(1)
    const row = await onJih((tx) =>
      tx.customerNote.findUniqueOrThrow({ where: { id: noteId }, select: { customerProfileId: true } }),
    )
    expect(row.customerProfileId).toBe(survivor)
  })

  it('a desk write queued behind the merge waits and answers CUSTOMER_MERGED, writing nothing', async () => {
    const { survivor, duplicate } = await deskPair()
    const holder = holdExclusive(duplicate)
    await holder.held
    const merged = merge(survivor, duplicate)
    await untilWaiting(1)
    const note = addNote(duplicate).then(
      () => null,
      (err: unknown) => err,
    )
    await untilWaiting(2)
    holder.release()
    await holder.done
    expect((await merged).status).toBe(200)
    expect(await note).toMatchObject({ code: 'CUSTOMER_MERGED', details: [survivor] })
    const notes = await onJih((tx) =>
      tx.customerNote.count({ where: { customerProfileId: { in: [survivor, duplicate] } } }),
    )
    expect(notes).toBe(0)
  })

  const claimAs = (email: string) =>
    request(app.getHttpServer())
      .post(centreUrl('jih', `/${ME_TAG}/${PROFILE_PATH}`))
      .set(getAuthHeader('test-claimer', { subject: randomUUID(), email }))
      .send({
        firstName: 'Tomas',
        lastName: 'Cerny',
        phone: null,
        language: 'cs',
        acceptTerms: true,
        marketingConsent: false,
      })
      .then((res) => ({ status: res.status, body: res.body as { code?: string; details?: string[] } }))

  it('a claim queued behind the merge answers CUSTOMER_MERGED; the survivor took the e-mail', async () => {
    const { survivor, duplicate, email } = await deskPair()
    const holder = holdExclusive(duplicate)
    await holder.held
    const merged = merge(survivor, duplicate)
    await untilWaiting(1)
    const claim = claimAs(email)
    await untilWaiting(2)
    holder.release()
    await holder.done
    expect((await merged).status).toBe(200)
    const claimed = await claim
    expect({ status: claimed.status, code: claimed.body.code, details: claimed.body.details }).toEqual({
      status: 409,
      code: 'CUSTOMER_MERGED',
      details: [survivor],
    })
    const rows = await onJih((tx) =>
      tx.customerProfile.findMany({
        where: { id: { in: [survivor, duplicate] } },
        select: { id: true, userAccountId: true, mergedIntoId: true, emailNormalized: true },
      }),
    )
    expect(new Map(rows.map(({ id, ...row }) => [id, row]))).toEqual(
      new Map([
        [survivor, { userAccountId: null, mergedIntoId: null, emailNormalized: email }],
        [duplicate, { userAccountId: null, mergedIntoId: survivor, emailNormalized: email }],
      ]),
    )
  })

  it('a claim that takes its shared lock first wins; the merge then refuses to merge the account away', async () => {
    const { survivor, duplicate, email } = await deskPair()
    const holder = holdExclusive(duplicate)
    await holder.held
    const claim = claimAs(email)
    await untilWaiting(1)
    const merged = merge(survivor, duplicate)
    await untilWaiting(2)
    holder.release()
    await holder.done
    expect((await claim).status).toBe(201)
    const res = await merged
    expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: 'MERGE_ACCOUNT_ON_DUPLICATE' })
    const row = await onJih((tx) =>
      tx.customerProfile.findUniqueOrThrow({
        where: { id: duplicate },
        select: { userAccountId: true, mergedIntoId: true },
      }),
    )
    expect({ claimed: row.userAccountId !== null, mergedIntoId: row.mergedIntoId }).toEqual({
      claimed: true,
      mergedIntoId: null,
    })
  })
})
