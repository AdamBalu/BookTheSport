import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CREDIT_SETTINGS_PATH } from '../../src/centre/credit-settings/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { expectStaffProtected } from '../utils/security.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const ROUTE = centreUrl('jih', `/${CREDIT_SETTINGS_PATH}`)

const OFF = {
  presetsMinor: [] as number[],
  customAllowed: false,
  customMinMinor: null,
  customMaxMinor: null,
  expiryMonths: null,
  payoutAllowed: false,
  currency: 'CZK',
}

describe('CreditSettingsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let adminAccountId: string

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    adminAccountId = await accountIdOf(db, 'test-centre-admin')
  })

  beforeEach(async () => {
    for (const centreId of [JIH, SEVER]) {
      await inCentre(db, centreId, async (tx) => {
        await tx.centreSettings.update({
          where: { centreId },
          data: {
            creditTopUpPresetsMinor: [],
            creditCustomAmountAllowed: false,
            creditCustomMinMinor: null,
            creditCustomMaxMinor: null,
            creditExpiryMonths: null,
            creditPayoutAllowed: false,
          },
        })
        await tx.auditLogEntry.deleteMany({ where: { centreId, entityType: 'CreditSettings' } })
      })
    }
  })

  afterAll(async () => {
    await app.close()
  })

  const patch = (body: object) =>
    request(app.getHttpServer()).patch(ROUTE).set(getAuthHeader('test-centre-admin')).send(body)
  const auditEntries = () =>
    inCentre(db, JIH, (tx) =>
      tx.auditLogEntry.findMany({
        where: { centreId: JIH, entityType: 'CreditSettings' },
        orderBy: { createdAt: 'asc' },
        select: { actorAccountId: true, oldValues: true, newValues: true },
      }),
    )

  describe('access', () => {
    it('is centre-admin only on both routes, so reception gets 403', async () => {
      const guard = { minRole: StaffRoleEnum.CENTRE_ADMIN }
      await expectStaffProtected(app, 'get', ROUTE, guard)
      await expectStaffProtected(app, 'patch', ROUTE, guard)
    })

    it('answers no-store', async () => {
      const res = await request(app.getHttpServer()).get(ROUTE).set(getAuthHeader('test-centre-admin')).expect(200)
      expect(res.headers['cache-control']).toBe('no-store')
    })

    it("another centre's admin is 404 here and reads their own", async () => {
      const header = getAuthHeader('test-sever-admin')
      await request(app.getHttpServer()).get(ROUTE).set(header).expect(404)
      const own = await request(app.getHttpServer())
        .get(centreUrl('sever', `/${CREDIT_SETTINGS_PATH}`))
        .set(header)
        .expect(200)
      expect(own.body).toEqual({ ...OFF, currency: 'EUR' })
    })
  })

  describe(`[GET] /${CREDIT_SETTINGS_PATH}`, () => {
    it('promises nothing on a new centre', async () => {
      const res = await request(app.getHttpServer()).get(ROUTE).set(getAuthHeader('test-centre-admin')).expect(200)
      expect(res.body).toEqual(OFF)
    })
  })

  describe(`[PATCH] /${CREDIT_SETTINGS_PATH}`, () => {
    it('saves one field per request, keeps the others, and audits only what changed', async () => {
      const first = await patch({ presetsMinor: [50_000, 100_000] }).expect(200)
      expect(first.body).toEqual({ ...OFF, presetsMinor: [50_000, 100_000] })
      const second = await patch({ payoutAllowed: true }).expect(200)
      expect(second.body).toEqual({ ...OFF, presetsMinor: [50_000, 100_000], payoutAllowed: true })
      const third = await patch({ expiryMonths: 24 }).expect(200)
      expect(third.body).toEqual({ ...OFF, presetsMinor: [50_000, 100_000], payoutAllowed: true, expiryMonths: 24 })

      expect(await auditEntries()).toEqual([
        {
          actorAccountId: adminAccountId,
          oldValues: { presetsMinor: [] },
          newValues: { presetsMinor: [50_000, 100_000] },
        },
        { actorAccountId: adminAccountId, oldValues: { payoutAllowed: false }, newValues: { payoutAllowed: true } },
        { actorAccountId: adminAccountId, oldValues: { expiryMonths: null }, newValues: { expiryMonths: 24 } },
      ])
    })

    it('stores the actor as updatedBy', async () => {
      await patch({ payoutAllowed: true }).expect(200)
      const { updatedBy } = await inCentre(db, JIH, (tx) =>
        tx.centreSettings.findUniqueOrThrow({ where: { centreId: JIH }, select: { updatedBy: true } }),
      )
      expect(updatedBy).toBe(adminAccountId)
    })

    it('writes nothing for an empty body or the same value', async () => {
      expect((await patch({}).expect(200)).body).toEqual(OFF)
      await patch({ payoutAllowed: false }).expect(200)
      expect(await auditEntries()).toEqual([])
    })

    it('stamps when the expiry rule changed, and only then: a warning from before it proves nothing', async () => {
      const stampOf = async () =>
        (
          await inCentre(db, JIH, (tx) =>
            tx.centreSettings.findUniqueOrThrow({ where: { centreId: JIH }, select: { creditExpiryChangedAt: true } }),
          )
        ).creditExpiryChangedAt
      await patch({ expiryMonths: 12 }).expect(200)
      const first = await stampOf()
      expect(first).toEqual(expect.any(Date))
      await patch({ payoutAllowed: true }).expect(200)
      await patch({ expiryMonths: 12 }).expect(200)
      expect(await stampOf()).toEqual(first)
      await new Promise((resolve) => setTimeout(resolve, 5))
      await patch({ expiryMonths: 24 }).expect(200)
      expect((await stampOf())?.getTime()).toBeGreaterThan(first?.getTime() ?? 0)
    })

    it('takes an amount up to the limit and answers 400 above it, however large', async () => {
      await patch({ presetsMinor: [2_000_000_000] }).expect(200)
      await patch({ customMaxMinor: 2_000_000_000 }).expect(200)

      for (const amount of [2_000_000_100, 48_002_232_300]) {
        const preset = await patch({ presetsMinor: [amount] }).expect(400)
        expect(preset.body.code).toBe('VALIDATION_FAILED')
        const max = await patch({ customMaxMinor: amount }).expect(400)
        expect(max.body.code).toBe('VALIDATION_FAILED')
      }
    })

    it('clears the expiry rule with null', async () => {
      await patch({ expiryMonths: 3 }).expect(200)
      expect((await patch({ expiryMonths: null }).expect(200)).body).toEqual(OFF)
    })

    it('fills the currency default when a custom amount is switched on with no range', async () => {
      expect((await patch({ customAllowed: true }).expect(200)).body).toEqual({
        ...OFF,
        customAllowed: true,
        customMinMinor: 10_000,
        customMaxMinor: 2_000_000,
      })
      const sever = await request(app.getHttpServer())
        .patch(centreUrl('sever', `/${CREDIT_SETTINGS_PATH}`))
        .set(getAuthHeader('test-sever-admin'))
        .send({ customAllowed: true })
        .expect(200)
      expect(sever.body).toEqual({
        ...OFF,
        currency: 'EUR',
        customAllowed: true,
        customMinMinor: 500,
        customMaxMinor: 100_000,
      })
    })

    it('keeps a range already set, and fills only the missing side', async () => {
      await patch({ customMaxMinor: 50_000 }).expect(200)
      expect((await patch({ customAllowed: true }).expect(200)).body).toEqual({
        ...OFF,
        customAllowed: true,
        customMinMinor: 10_000,
        customMaxMinor: 50_000,
      })
    })

    it('keeps the range when a custom amount is switched off again', async () => {
      await patch({ customAllowed: true }).expect(200)
      expect((await patch({ customAllowed: false }).expect(200)).body).toEqual({
        ...OFF,
        customMinMinor: 10_000,
        customMaxMinor: 2_000_000,
      })
    })

    it('400s a maximum below the minimum', async () => {
      await patch({ customAllowed: true }).expect(200)
      const res = await patch({ customMaxMinor: 5_000 }).expect(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'The largest custom amount cannot be below the smallest.',
      })
      await patch({ customMinMinor: 2_000_100 }).expect(400)
    })

    it('accepts six presets and refuses seven', async () => {
      const six = [10_000, 20_000, 30_000, 40_000, 50_000, 60_000]
      await patch({ presetsMinor: six }).expect(200)
      const res = await patch({ presetsMinor: [...six, 70_000] }).expect(400)
      expect(res.body.details).toEqual(['presetsMinor must contain no more than 6 elements'])
    })

    it.each([
      ['a fraction of a unit', 10_050],
      ['zero', 0],
    ])('refuses a preset of %s', async (_label, preset) => {
      await patch({ presetsMinor: [preset] }).expect(400)
    })

    it('refuses the same preset twice', async () => {
      const res = await patch({ presetsMinor: [10_000, 10_000] }).expect(400)
      expect(res.body.details).toEqual(["All presetsMinor's elements must be unique"])
    })

    it.each([2, 121])('refuses %d months', async (months) => {
      await patch({ expiryMonths: months }).expect(400)
    })

    it.each([3, 120])('takes %d months', async (months) => {
      await patch({ expiryMonths: months }).expect(200)
    })

    it('refuses a property it does not know', async () => {
      const res = await patch({ bonus: 1 }).expect(400)
      expect(res.body.details).toEqual(['property bonus should not exist'])
    })
  })
})
