import { INestApplication } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'

import { Prisma } from '../../generated/prisma'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TEST_IDENTITIES } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { AppException } from '../../src/common/exceptions/app.exception'
import { mergedProfileIds } from '../../src/customer/merged-profiles'
import { OnlineStandingService } from '../../src/customer/online-standing'
import { CustomerProfileLock } from '../../src/customer/profile-lock'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createCustomerTestApp } from './customer-app'

const JIH = CENTRE_IDS.jih
type Tx = Parameters<Parameters<TenantDb['run']>[1]>[0]

/** This backend's granted advisory locks, as (mode, key) with the key the lock protocol hashes. */
const heldLocks = (tx: Tx) => tx.$queryRaw<{ mode: string; key: string }[]>`
  SELECT l.mode, ((l.classid::bigint << 32) | l.objid::bigint)::text AS key
  FROM pg_locks l WHERE l.locktype = 'advisory' AND l.granted AND l.pid = pg_backend_pid()
  ORDER BY key`
const lockKey = (tx: Tx, profileId: string) => tx.$queryRaw<{ key: string }[]>`
  SELECT hashtextextended(${`customer:${profileId}`}, 0)::text AS key`

/**
 * The shared profile helpers of customers design §6.1, §7.1 (`src/customer/`): the profile lock protocol, the staff
 * block check and the merged-profile reader, each in a tenant transaction at jih as bts_app.
 */
describe('Customer profile helpers', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let mergedA: string
  let mergedB: string

  beforeAll(async () => {
    ;({ app, db } = await createCustomerTestApp())
    const merged = (mergedAt: string) =>
      db.customerProfile.create({
        data: { centreId: JIH, language: 'cs', mergedIntoId: PEOPLE_IDS.walkIn, mergedAt: new Date(mergedAt) },
        select: { id: true },
      })
    mergedB = (await merged('2026-10-30T10:00:00Z')).id
    mergedA = (await merged('2026-10-29T10:00:00Z')).id
  })

  afterAll(async () => {
    await app.close()
  })

  const inJih = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> =>
    app.get(ClsService).run(() => app.get(TenantDb).run(JIH, fn))
  const lock = () => app.get(CustomerProfileLock)

  describe('CustomerProfileLock', () => {
    it('exclusive takes one exclusive transaction lock per distinct profile', async () => {
      const ids = [PEOPLE_IDS.walkIn, PEOPLE_IDS.martinKratky, PEOPLE_IDS.walkIn]
      const { held, keys } = await inJih(async (tx) => {
        await lock().exclusive(tx, ids)
        const expected = [await lockKey(tx, PEOPLE_IDS.walkIn), await lockKey(tx, PEOPLE_IDS.martinKratky)]
        return { held: await heldLocks(tx), keys: expected.map(([row]) => row?.key ?? '') }
      })
      expect(held).toEqual(keys.sort().map((key) => ({ mode: 'ExclusiveLock', key })))
      expect(await inJih(heldLocks)).toEqual([]) // released with the transaction
    })

    it('share takes the shared lock and answers the live profile', async () => {
      const { profile, held, key } = await inJih(async (tx) => ({
        profile: await lock().share(tx, PEOPLE_IDS.walkIn),
        held: await heldLocks(tx),
        key: (await lockKey(tx, PEOPLE_IDS.walkIn))[0]?.key,
      }))
      expect(profile).toEqual(expect.objectContaining({ id: PEOPLE_IDS.walkIn, mergedIntoId: null }))
      expect(held).toEqual([{ mode: 'ShareLock', key }])
    })

    it('shareMany takes one shared lock per distinct profile and answers them live, in sorted order', async () => {
      const ids = [PEOPLE_IDS.walkIn, PEOPLE_IDS.martinKratky, PEOPLE_IDS.walkIn]
      const { profiles, held, keys } = await inJih(async (tx) => {
        const answered = await lock().shareMany(tx, ids)
        const expected = [await lockKey(tx, PEOPLE_IDS.walkIn), await lockKey(tx, PEOPLE_IDS.martinKratky)]
        return { profiles: answered, held: await heldLocks(tx), keys: expected.map(([row]) => row?.key ?? '') }
      })
      expect(profiles.map((p) => p.id)).toEqual([PEOPLE_IDS.walkIn, PEOPLE_IDS.martinKratky].sort())
      expect(held).toEqual(keys.sort().map((key) => ({ mode: 'ShareLock', key })))
      const error = await inJih((tx) => lock().shareMany(tx, [PEOPLE_IDS.walkIn, mergedA])).catch((err: unknown) => err)
      expect(error).toEqual(expect.objectContaining({ code: 'CUSTOMER_MERGED', details: [PEOPLE_IDS.walkIn] }))
    })

    it('locks an upper-case id under the key of its lower-case text (ParseUUIDPipe accepts both)', async () => {
      const upper = PEOPLE_IDS.walkIn.toUpperCase()
      const shared = await inJih(async (tx) => {
        await lock().share(tx, upper)
        return { held: await heldLocks(tx), key: (await lockKey(tx, PEOPLE_IDS.walkIn))[0]?.key }
      })
      expect(shared.held).toEqual([{ mode: 'ShareLock', key: shared.key }])
      const exclusive = await inJih(async (tx) => {
        await lock().exclusive(tx, [upper, PEOPLE_IDS.walkIn])
        return heldLocks(tx)
      })
      expect(exclusive).toEqual([{ mode: 'ExclusiveLock', key: shared.key }])
    })

    it('share answers 409 CUSTOMER_MERGED with the survivor for a merged profile', async () => {
      const error = await inJih((tx) => lock().share(tx, mergedA)).catch((err: unknown) => err)
      expect(error).toBeInstanceOf(AppException)
      expect(error).toEqual(
        expect.objectContaining({ code: 'CUSTOMER_MERGED', details: [PEOPLE_IDS.walkIn], message: expect.any(String) }),
      )
      expect((error as AppException).getStatus()).toBe(409)
    })

    it.each([
      ['an unknown', '00000000-0000-4000-8000-00000000dead'],
      ['another centre’s', PEOPLE_IDS.severCustomer],
    ])('share answers P2025 (404) for %s profile', async (_label, id) => {
      const error = await inJih((tx) => lock().share(tx, id)).catch((err: unknown) => err)
      expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError)
      expect((error as Prisma.PrismaClientKnownRequestError).code).toBe('P2025')
    })
  })

  describe('OnlineStandingService.onlineBlocked', () => {
    it("is true only while staff block the profile here; the person's sever profile is untouched", async () => {
      const blocked = () => inJih((tx) => app.get(OnlineStandingService).onlineBlocked(tx, PEOPLE_IDS.jihBlocked))
      expect(await blocked()).toBe(false)
      const reception = await db.userAccount.findUniqueOrThrow({
        where: { keycloakSubject: TEST_IDENTITIES['test-reception'].subject },
      })
      const staff = await db.staffMember.findFirstOrThrow({ where: { centreId: JIH, userAccountId: reception.id } })
      await db.customerProfile.update({
        where: { id: PEOPLE_IDS.jihBlocked },
        data: { blockedAt: new Date(), blockReason: 'Opakované neplacení', blockedByStaffId: staff.id },
      })
      try {
        expect(await blocked()).toBe(true)
        const sever = await app
          .get(ClsService)
          .run(() =>
            app
              .get(TenantDb)
              .run(CENTRE_IDS.sever, (tx) => app.get(OnlineStandingService).onlineBlocked(tx, PEOPLE_IDS.severBlocked)),
          )
        expect(sever).toBe(false)
      } finally {
        await db.customerProfile.update({
          where: { id: PEOPLE_IDS.jihBlocked },
          data: { blockedAt: null, blockReason: null, blockedByStaffId: null },
        })
      }
    })
  })

  describe('mergedProfileIds', () => {
    it('lists the profiles merged into the survivor, oldest merge first, without the survivor', async () => {
      expect(await inJih((tx) => mergedProfileIds(tx, PEOPLE_IDS.walkIn))).toEqual([mergedA, mergedB])
      expect(await inJih((tx) => mergedProfileIds(tx, PEOPLE_IDS.martinKratky))).toEqual([])
    })
  })
})
