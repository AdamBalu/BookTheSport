import { INestApplication } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import request from 'supertest'

import { BookingStatus, GroupMembershipSource } from '../../generated/prisma'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { addDays, fromLocalDate } from '../../src/catalogue/availability/local-time'
import { CustomerProfileLock } from '../../src/customer/profile-lock'
import {
  BLOCK_PATH,
  BOOKING_LIMIT_LIFT_PATH,
  CONTACT_PATH,
  CUSTOMER_PARAM,
  GROUP_MEMBERSHIPS_PATH,
  MEMBERSHIP_PARAM,
  NOTE_PARAM,
  NOTE_PATH,
  NOTES_PATH,
  PAY_LATER_PATH,
  REVOKE_PATH,
} from '../../src/customer-desk/config'
import { PricingModule } from '../../src/pricing/pricing.module'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ConfigScope } from '../../src/tenancy/config-scope'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { invalid } from '../utils/catalogue-items.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { cardBooking, createCardTestApp, deskProfile, JIH, LIMIT_RULE } from './card-fixtures'
import { customerUrl, deskAudit, deskUrl, jihStaffId } from './desk-fixtures'

const AT = '2026-11-04T09:00:00.000Z'
const TODAY = '2026-11-04'
const EVA = PEOPLE_IDS.evaSvobodova
const UNKNOWN = '00000000-0000-4000-8000-000000000000'
const REASON = 'Opakované neplacení'

/** The advisory locks this request's backend holds, by mode, read inside its transaction. */
interface LockProbe {
  lock: 'profile' | 'config'
  mode: string
  held: number
}

/**
 * Customers T5 (design §2.5, §2.6, §6.1; CUS-7, BKG-7, BKG-5): reception blocks and unblocks online booking with a
 * staff-internal reason and lifts the BKG-7 limit; the centre admin sets trusted pay later. Every desk write takes the
 * profile's shared lock before its first read, and grants the shared configuration lock.
 */
describe('CustomerStandingController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let accounts: Record<'reception' | 'admin', string>
  let jana: string
  let merged: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const api = () => request(app.getHttpServer())
  const as = (username: TestUsername = 'test-reception') => getAuthHeader(username)
  const profileOf = (id: string) =>
    onJih((tx) =>
      tx.customerProfile.findUniqueOrThrow({
        where: { id },
        select: {
          blockedAt: true,
          blockReason: true,
          blockedByStaffId: true,
          bookingLimitLiftedAt: true,
          trustedPayLater: true,
          updatedBy: true,
        },
      }),
    )
  const resetJana = () =>
    onJih((tx) =>
      tx.customerProfile.update({
        where: { id: jana },
        data: {
          blockedAt: null,
          blockReason: null,
          blockedByStaffId: null,
          bookingLimitLiftedAt: null,
          trustedPayLater: false,
        },
      }),
    )
  const expectMerged = (res: request.Response) => {
    expect({ status: res.status, code: res.body.code, details: res.body.details }).toEqual({
      status: 409,
      code: 'CUSTOMER_MERGED',
      details: [EVA],
    })
  }

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    accounts = { reception: await accountIdOf(db, 'test-reception'), admin: await accountIdOf(db, 'test-centre-admin') }
    await onJih(async (tx) => {
      jana = await deskProfile(tx, { firstName: 'Jana', lastName: 'Malá', phoneE164: null })
      merged = await deskProfile(tx, { firstName: 'Eva', lastName: 'Svobodová', phoneE164: null })
      await tx.customerProfile.update({ where: { id: merged }, data: { mergedIntoId: EVA, mergedAt: new Date(AT) } })
      // Two late cancellations within jih's 90 days: limited under the 2 / 90 / 1 000 Kč rule.
      for (const [n, kind] of [
        [-10, 'cancellation_fee'],
        [-40, 'no_show_fee'],
      ] as const)
        await cardBooking(tx, {
          profileId: jana,
          startsAt: jihAt(addDays(TODAY, n), '18:00'),
          status: kind === 'no_show_fee' ? BookingStatus.no_show : BookingStatus.cancelled,
          paid: true,
          fee: { kind, amountMinor: 10_000, dueMinor: null, at: jihAt(addDays(TODAY, n), '17:00') },
        })
    })
  })

  beforeEach(() => {
    freezeDate(AT)
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    await resetJana()
    await onJih((tx) => tx.auditLogEntry.deleteMany())
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[PUT] ${BLOCK_PATH}`, () => {
    const url = (id: string) => customerUrl(BLOCK_PATH, id)
    const block = (id: string, body: object, username?: TestUsername) => api().put(url(id)).set(as(username)).send(body)

    it('has the staff security matrix', async () => {
      await expectStaffProtected(app, 'put', url(jana), { minRole: StaffRoleEnum.RECEPTION })
    })

    it("answers another centre's customer and an unknown id with 404", async () => {
      await expectForeignCentre404(app, 'put', url(PEOPLE_IDS.severBlocked), { reason: REASON })
      await expectForeignCentre404(app, 'put', url(UNKNOWN), { reason: REASON })
    })

    it('blocks with the reason, who and when; the audit entry holds no reason', async () => {
      const res = await block(jana, { reason: `  ${REASON} ` })
      expect({ status: res.status, body: res.body }).toEqual({
        status: 200,
        body: { since: AT, reason: REASON, byName: 'Test Reception' },
      })
      expect(res.headers['cache-control']).toBe('no-store')
      expect(await profileOf(jana)).toMatchObject({
        blockedAt: new Date(AT),
        blockReason: REASON,
        blockedByStaffId: await jihStaffId(db, 'test-reception'),
        updatedBy: accounts.reception,
      })
      expect(await deskAudit(db, 'CustomerProfile')).toEqual([
        {
          actorAccountId: accounts.reception,
          entityId: jana,
          oldValues: { blocked: false },
          newValues: { blocked: true },
        },
      ])
    })

    it('re-blocks with a new reason: since, reason and who are set again, audited by date only', async () => {
      await block(jana, { reason: REASON }).expect(200)
      freezeDate('2026-11-04T10:00:00.000Z')
      const res = await block(jana, { reason: 'Neplatí dluhy' }, 'test-centre-admin')
      expect(res.body).toEqual({
        since: '2026-11-04T10:00:00.000Z',
        reason: 'Neplatí dluhy',
        byName: 'Test CentreAdmin',
      })
      expect(
        (await deskAudit(db, 'CustomerProfile')).map(({ oldValues, newValues }) => ({ oldValues, newValues })),
      ).toEqual([
        { oldValues: { blocked: false }, newValues: { blocked: true } },
        { oldValues: { blockedAt: AT }, newValues: { blockedAt: '2026-11-04T10:00:00.000Z' } },
      ])
    })

    it('refuses an empty or a too long reason and fields the desk does not set', async () => {
      const empty = await block(jana, {})
      expect(empty.body).toEqual(
        invalid(['reason must be a string', 'reason must be longer than or equal to 1 characters']),
      )
      const long = await block(jana, { reason: 'x'.repeat(201) })
      expect(long.body).toEqual(invalid(['reason must be shorter than or equal to 200 characters']))
      // ❤️ is two code points: as the reason's CHECK counts them, never a raw 23514.
      const hearts = await block(jana, { reason: '❤️'.repeat(200) })
      expect(hearts.body).toEqual(invalid(['reason must be shorter than or equal to 200 characters']))
      const extra = await block(jana, { reason: REASON, blockedAt: AT, blockedByStaffId: UNKNOWN })
      expect(extra.body).toEqual(
        invalid(['property blockedAt should not exist', 'property blockedByStaffId should not exist']),
      )
      expect((await profileOf(jana)).blockedAt).toBeNull()
    })

    it('answers a merged profile with 409 CUSTOMER_MERGED', async () => {
      expectMerged(await block(merged, { reason: REASON }))
    })
  })

  describe(`[DELETE] ${BLOCK_PATH}`, () => {
    const url = (id: string) => customerUrl(BLOCK_PATH, id)

    it('has the staff security matrix', async () => {
      await expectStaffProtected(app, 'delete', url(jana), { minRole: StaffRoleEnum.RECEPTION })
    })

    it("answers another centre's customer with 404", async () => {
      await expectForeignCentre404(app, 'delete', url(PEOPLE_IDS.severBlocked))
    })

    it('unblocks, idempotently, with one audit entry', async () => {
      await api().put(url(jana)).set(as()).send({ reason: REASON }).expect(200)
      await api().delete(url(jana)).set(as()).expect(204)
      await api().delete(url(jana)).set(as()).expect(204)
      expect(await profileOf(jana)).toMatchObject({ blockedAt: null, blockReason: null, blockedByStaffId: null })
      expect(
        (await deskAudit(db, 'CustomerProfile')).map(({ oldValues, newValues }) => ({ oldValues, newValues })),
      ).toEqual([
        { oldValues: { blocked: false }, newValues: { blocked: true } },
        { oldValues: { blocked: true }, newValues: { blocked: false } },
      ])
    })

    it('answers a merged profile with 409 CUSTOMER_MERGED', async () => {
      expectMerged(await api().delete(url(merged)).set(as()))
    })
  })

  describe(`[POST] ${BOOKING_LIMIT_LIFT_PATH}`, () => {
    const url = (id: string) => customerUrl(BOOKING_LIMIT_LIFT_PATH, id)
    const limit = (overrides: object) => ({
      enabled: true,
      count: LIMIT_RULE.lateCancelLimitCount,
      periodDays: LIMIT_RULE.lateCancelPeriodDays,
      depositMinor: LIMIT_RULE.lateCancelDepositMinor,
      ...overrides,
    })

    it('has the staff security matrix', async () => {
      await expectStaffProtected(app, 'post', url(jana), { minRole: StaffRoleEnum.RECEPTION })
    })

    it("answers another centre's customer with 404", async () => {
      await expectForeignCentre404(app, 'post', url(PEOPLE_IDS.severCustomer))
    })

    it('lifts the BKG-7 limit: the strikes before now stop counting', async () => {
      const card = await api().get(customerUrl(':customerId/card', jana)).set(as()).expect(200)
      expect(card.body.limit).toEqual(limit({ strikes: 2, lateCancels: 1, noShows: 1, limited: true, liftedAt: null }))
      const res = await api().post(url(jana)).set(as())
      expect({ status: res.status, body: res.body }).toEqual({
        status: 200,
        body: limit({ strikes: 0, lateCancels: 0, noShows: 0, limited: false, liftedAt: AT }),
      })
      expect(await profileOf(jana)).toMatchObject({ bookingLimitLiftedAt: new Date(AT), updatedBy: accounts.reception })
      expect(await deskAudit(db, 'CustomerProfile')).toEqual([
        {
          actorAccountId: accounts.reception,
          entityId: jana,
          oldValues: { bookingLimitLiftedAt: null },
          newValues: { bookingLimitLiftedAt: AT },
        },
      ])
    })

    it('answers a merged profile with 409 CUSTOMER_MERGED', async () => {
      expectMerged(await api().post(url(merged)).set(as()))
    })
  })

  describe(`[PUT] ${PAY_LATER_PATH}`, () => {
    const url = (id: string) => customerUrl(PAY_LATER_PATH, id)
    const put = (id: string, body: object, username: TestUsername = 'test-centre-admin') =>
      api().put(url(id)).set(as(username)).send(body)

    it('is the centre admin’s (reception 403 FORBIDDEN)', async () => {
      await expectStaffProtected(app, 'put', url(jana), { minRole: StaffRoleEnum.CENTRE_ADMIN })
    })

    it("answers another centre's customer with 404", async () => {
      await expectForeignCentre404(app, 'put', url(PEOPLE_IDS.severCustomer), { trusted: true })
    })

    it('sets and clears trusted pay later; the same value again is a no-op', async () => {
      const on = await put(jana, { trusted: true })
      expect({ status: on.status, body: on.body }).toEqual({ status: 200, body: { trusted: true } })
      await put(jana, { trusted: true }).expect(200)
      const off = await put(jana, { trusted: false })
      expect(off.body).toEqual({ trusted: false })
      expect(await deskAudit(db, 'CustomerProfile')).toEqual([
        {
          actorAccountId: accounts.admin,
          entityId: jana,
          oldValues: { trustedPayLater: false },
          newValues: { trustedPayLater: true },
        },
        {
          actorAccountId: accounts.admin,
          entityId: jana,
          oldValues: { trustedPayLater: true },
          newValues: { trustedPayLater: false },
        },
      ])
    })

    it('refuses a missing or a non-boolean value and fields the desk does not set', async () => {
      expect((await put(jana, {})).body).toEqual(invalid(['trusted must be a boolean value']))
      expect((await put(jana, { trusted: 'yes' })).body).toEqual(invalid(['trusted must be a boolean value']))
      expect((await put(jana, { trusted: true, trustedPayLater: true })).body).toEqual(
        invalid(['property trustedPayLater should not exist']),
      )
    })

    it('answers a merged profile with 409 CUSTOMER_MERGED', async () => {
      expectMerged(await put(merged, { trusted: true }))
    })
  })

  /**
   * Customers design §6.1, §2.4: the spies wrap the real locks and count this backend's granted advisory locks in
   * `pg_locks` by mode around them; a desk write that skipped `share` records no profile probe.
   */
  describe('desk write locks', () => {
    let probes: LockProbe[]
    let shared: string[]

    beforeEach(() => {
      probes = []
      shared = []
      const txHost = app.get<TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>>(TransactionHost)
      const heldIn = async (mode: string) => {
        const [row] = await txHost.tx.$queryRaw<{ held: number }[]>`
          SELECT count(*)::int AS held FROM pg_locks
          WHERE locktype = 'advisory' AND granted AND mode = ${mode} AND pid = pg_backend_pid()`
        return row?.held ?? 0
      }
      const profileLock = app.get(CustomerProfileLock)
      const share = profileLock.share.bind(profileLock)
      jest.spyOn(profileLock, 'share').mockImplementation(async (tx, profileId) => {
        shared.push(profileId)
        const profile = await share(tx, profileId)
        probes.push({ lock: 'profile', mode: 'ShareLock', held: await heldIn('ShareLock') })
        return profile
      })
      const config = app.select(PricingModule).get(ConfigScope, { strict: true })
      const lockShared = config.lockShared.bind(config)
      jest.spyOn(config, 'lockShared').mockImplementation(async () => {
        const before = await heldIn('ShareLock')
        await lockShared()
        probes.push({ lock: 'config', mode: 'ShareLock', held: (await heldIn('ShareLock')) - before })
      })
    })

    afterEach(async () => {
      await onJih(async (tx) => {
        await tx.customerNote.deleteMany()
        await tx.customerGroupMembership.deleteMany({ where: { customerProfileId: jana } })
      })
    })

    const noteOf = async () => {
      const authorStaffId = await jihStaffId(db, 'test-reception')
      return onJih(
        async (tx) =>
          (
            await tx.customerNote.create({
              data: { centreId: JIH, customerProfileId: jana, authorStaffId, text: 'Poznámka' },
            })
          ).id,
      )
    }
    const membershipOf = () =>
      onJih(
        async (tx) =>
          (
            await tx.customerGroupMembership.create({
              data: {
                centreId: JIH,
                customerProfileId: jana,
                groupId: PRICING_IDS.groups.seniori,
                source: GroupMembershipSource.desk_verified,
                validFrom: fromLocalDate(TODAY),
              },
            })
          ).id,
      )

    it.each([
      [
        'edit the contact',
        'patch',
        () => Promise.resolve(customerUrl(CONTACT_PATH, jana)),
        { phone: '603111222' },
        200,
      ],
      ['add a note', 'post', () => Promise.resolve(customerUrl(NOTES_PATH, jana)), { text: 'Poznámka' }, 201],
      [
        'delete a note',
        'delete',
        async () => deskUrl(NOTE_PATH, { [CUSTOMER_PARAM]: jana, [NOTE_PARAM]: await noteOf() }),
        undefined,
        204,
      ],
      ['block', 'put', () => Promise.resolve(customerUrl(BLOCK_PATH, jana)), { reason: REASON }, 200],
      ['unblock', 'delete', () => Promise.resolve(customerUrl(BLOCK_PATH, jana)), undefined, 204],
      ['lift the limit', 'post', () => Promise.resolve(customerUrl(BOOKING_LIMIT_LIFT_PATH, jana)), undefined, 200],
      ['set pay later', 'put', () => Promise.resolve(customerUrl(PAY_LATER_PATH, jana)), { trusted: true }, 200],
    ] as const)('%s takes the shared profile lock', async (_label, method, urlOf, body, status) => {
      const call = api()
        [method](await urlOf())
        .set(as('test-centre-admin'))
      await (body === undefined ? call : call.send(body)).expect(status)
      expect({ shared, probes }).toEqual({ shared: [jana], probes: [{ lock: 'profile', mode: 'ShareLock', held: 1 }] })
    })

    it.each([
      [
        'grant',
        () => Promise.resolve(customerUrl(GROUP_MEMBERSHIPS_PATH, jana)),
        { groupId: PRICING_IDS.groups.seniori },
        201,
      ],
      [
        'revoke',
        async () => deskUrl(REVOKE_PATH, { [CUSTOMER_PARAM]: jana, [MEMBERSHIP_PARAM]: await membershipOf() }),
        undefined,
        200,
      ],
    ] as const)(
      '%s takes the shared profile lock, then the shared configuration lock',
      async (_label, urlOf, body, status) => {
        const call = api()
          .post(await urlOf())
          .set(as())
        await (body === undefined ? call : call.send(body)).expect(status)
        expect({ shared, probes }).toEqual({
          shared: [jana],
          probes: [
            { lock: 'profile', mode: 'ShareLock', held: 1 },
            { lock: 'config', mode: 'ShareLock', held: 1 },
          ],
        })
      },
    )
  })

  /** Customers design §6.1: a desk write on a merged profile answers 409 with the survivor and writes nothing. */
  describe('merged profile', () => {
    let noteId: string
    let membershipId: number

    beforeAll(async () => {
      const authorStaffId = await jihStaffId(db, 'test-reception')
      await onJih(async (tx) => {
        noteId = (
          await tx.customerNote.create({
            data: { centreId: JIH, customerProfileId: merged, authorStaffId, text: 'Před sloučením' },
          })
        ).id
        membershipId = (
          await tx.customerGroupMembership.create({
            data: {
              centreId: JIH,
              customerProfileId: merged,
              groupId: PRICING_IDS.groups.seniori,
              source: GroupMembershipSource.desk_verified,
              validFrom: fromLocalDate(TODAY),
            },
          })
        ).id
      })
    })

    /** Everything a desk write could change on the merged profile. */
    const snapshot = () =>
      onJih(async (tx) => ({
        profile: await tx.customerProfile.findUniqueOrThrow({ where: { id: merged } }),
        people: await tx.person.findMany({ where: { customerProfileId: merged } }),
        notes: await tx.customerNote.findMany({ where: { customerProfileId: merged } }),
        memberships: await tx.customerGroupMembership.findMany({ where: { customerProfileId: merged } }),
        audit: await tx.auditLogEntry.count(),
      }))

    it.each([
      ['edit the contact', 'patch', () => customerUrl(CONTACT_PATH, merged), { phone: '603111222' }],
      ['add a note', 'post', () => customerUrl(NOTES_PATH, merged), { text: 'Poznámka' }],
      [
        'delete a note',
        'delete',
        () => deskUrl(NOTE_PATH, { [CUSTOMER_PARAM]: merged, [NOTE_PARAM]: noteId }),
        undefined,
      ],
      ['block', 'put', () => customerUrl(BLOCK_PATH, merged), { reason: REASON }],
      ['unblock', 'delete', () => customerUrl(BLOCK_PATH, merged), undefined],
      ['lift the limit', 'post', () => customerUrl(BOOKING_LIMIT_LIFT_PATH, merged), undefined],
      ['set pay later', 'put', () => customerUrl(PAY_LATER_PATH, merged), { trusted: true }],
      [
        'grant',
        'post',
        () => customerUrl(GROUP_MEMBERSHIPS_PATH, merged),
        { groupId: PRICING_IDS.groups.studenti, validUntil: '2027-06-30' },
      ],
      ['renew', 'post', () => customerUrl(GROUP_MEMBERSHIPS_PATH, merged), { groupId: PRICING_IDS.groups.seniori }],
      [
        'revoke',
        'post',
        () => deskUrl(REVOKE_PATH, { [CUSTOMER_PARAM]: merged, [MEMBERSHIP_PARAM]: membershipId }),
        undefined,
      ],
    ] as const)(
      '%s answers 409 CUSTOMER_MERGED [survivorId] and writes nothing',
      async (_label, method, urlOf, body) => {
        const before = await snapshot()
        const call = api()[method](urlOf()).set(as('test-centre-admin'))
        const res = await (body === undefined ? call : call.send(body))
        expect({ status: res.status, body: res.body }).toEqual({
          status: 409,
          body: {
            statusCode: 409,
            code: 'CUSTOMER_MERGED',
            message: 'This customer was merged into another profile.',
            details: [EVA],
          },
        })
        expect(await snapshot()).toEqual(before)
      },
    )
  })
})
