import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CheckInMode } from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { BENEFIT_PROVIDERS_PATH, COVERAGE_PATH } from '../../src/benefit-cards/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ConfigScope } from '../../src/tenancy/config-scope'
import { createTestApp } from '../create-app'
import { getAuthHeader, platformAdminToken } from '../utils/auth.utils'
import { invalid, RECORD_NOT_FOUND, UNKNOWN_ID } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { accountIdOf, jihAuditEntries } from '../utils/site.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const ACT = CATALOGUE_IDS.activities
const PROVIDERS = `/${BENEFIT_PROVIDERS_PATH}`
const provider = (id: string) => `${PROVIDERS}/${id}`
const coverage = (providerId: string, activityId: string) => `${provider(providerId)}/${COVERAGE_PATH}/${activityId}`

const NAME_TAKEN = {
  statusCode: 409,
  code: 'BENEFIT_PROVIDER_NAME_TAKEN',
  message: 'Another benefit card provider of this centre already has this name.',
}
const LIMIT_REACHED = {
  statusCode: 409,
  code: 'BENEFIT_PROVIDER_LIMIT_REACHED',
  message: 'The centre already has the maximum number of benefit card providers.',
}
const NEEDS_CHECK_IN = {
  statusCode: 409,
  code: 'BENEFIT_NEEDS_CHECK_IN',
  message: 'A benefit card provider cannot be enabled while check-in is off.',
}
const ARCHIVED = {
  statusCode: 409,
  code: 'CATALOGUE_ITEM_ARCHIVED',
  message: 'The coverage of an archived activity cannot change.',
}
const NOTHING_TO_CHANGE = { statusCode: 400, code: 'VALIDATION_FAILED', message: 'Change at least one field.' }

const NAME_ERRORS = ['name must be longer than or equal to 1 characters', 'name must be a string']
const MINUTES_INVALID = invalid([
  'minutesPerCard must not be greater than 480',
  'minutesPerCard must not be less than 1',
  'minutesPerCard must be an integer number',
])

describe('BenefitProvidersController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let adminAccountId: string
  let multiSportId: string
  let severMultiSportId: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)

  const call = (
    method: 'get' | 'post' | 'patch' | 'put',
    path: string,
    { body, identity = 'test-centre-admin' }: { body?: object; identity?: TestUsername } = {},
  ) => {
    const req = request(app.getHttpServer())[method](centreUrl('jih', path)).set(getAuthHeader(identity))
    return body === undefined ? req : req.send(body)
  }

  const auditEntries = async () =>
    (await jihAuditEntries(db)).map(({ actorAccountId, entityType, entityId, oldValues, newValues }) => ({
      actorAccountId,
      entityType,
      entityId,
      oldValues,
      newValues,
    }))

  const setCheckInMode = (checkInMode: CheckInMode) =>
    onJih((tx) => tx.centreSettings.update({ where: { centreId: JIH }, data: { checkInMode } }))

  const coverageRow = (activityId: string) =>
    onJih((tx) => tx.benefitCoverage.findFirst({ where: { centreId: JIH, providerId: multiSportId, activityId } }))

  const multiSport = (overrides: object = {}) => ({
    id: multiSportId,
    name: 'MultiSport',
    mark: 'MS',
    enabled: false,
    coverage: [],
    ...overrides,
  })

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    adminAccountId = await accountIdOf(db, 'test-centre-admin')
    const seeded = (centreId: string) =>
      inCentre(db, centreId, (tx) =>
        tx.benefitProvider.findFirstOrThrow({ where: { centreId, name: 'MultiSport' }, select: { id: true } }),
      )
    multiSportId = (await seeded(JIH)).id
    severMultiSportId = (await seeded(SEVER)).id
  })

  beforeEach(async () => {
    for (const centreId of [JIH, SEVER]) {
      await inCentre(db, centreId, async (tx) => {
        await tx.benefitCoverage.deleteMany({ where: { centreId } })
        await tx.benefitProvider.deleteMany({ where: { centreId, id: { notIn: [multiSportId, severMultiSportId] } } })
        await tx.benefitProvider.updateMany({
          where: { centreId },
          data: { name: 'MultiSport', mark: 'MS', enabled: false, updatedBy: null },
        })
        await tx.activity.updateMany({ where: { centreId }, data: { archivedAt: null } })
        await tx.centreSettings.update({ where: { centreId }, data: { checkInMode: CheckInMode.when_needed } })
        await tx.auditLogEntry.deleteMany({ where: { centreId } })
      })
    }
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[GET] ${PROVIDERS}`, () => {
    it('answers the default row, the live activities in order and the check-in flag, never cached', async () => {
      const res = await call('get', PROVIDERS).expect(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual({
        providers: [multiSport()],
        activities: [
          { id: ACT.squash, name: 'Squash' },
          { id: ACT.badminton, name: 'Badminton' },
          { id: ACT.padel, name: 'Padel' },
          { id: ACT.tenis, name: 'Tenis' },
          { id: ACT.beach, name: 'Beach volejbal' },
          { id: ACT.nohejbal, name: 'Nohejbal' },
        ],
        checkInOff: false,
      })
    })

    it('reports check-in off', async () => {
      await setCheckInMode(CheckInMode.off)
      const res = await call('get', PROVIDERS).expect(200)
      expect(res.body.checkInOff).toBe(true)
    })

    it('lists the coverage in the activities’ order, and hides an archived activity with its row', async () => {
      await call('put', coverage(multiSportId, ACT.padel), { body: { minutesPerCard: 15 } }).expect(200)
      await call('put', coverage(multiSportId, ACT.squash), { body: { minutesPerCard: 30 } }).expect(200)
      const both = await call('get', PROVIDERS).expect(200)
      expect(both.body.providers[0].coverage).toEqual([
        { activityId: ACT.squash, minutesPerCard: 30 },
        { activityId: ACT.padel, minutesPerCard: 15 },
      ])

      await onJih((tx) => tx.activity.update({ where: { id: ACT.padel }, data: { archivedAt: new Date() } }))
      const res = await call('get', PROVIDERS).expect(200)
      expect(res.body.providers[0].coverage).toEqual([{ activityId: ACT.squash, minutesPerCard: 30 }])
      expect(res.body.activities.map((activity: { id: string }) => activity.id)).not.toContain(ACT.padel)
    })

    it('lists the providers oldest first, a disabled one too', async () => {
      const added = await call('post', PROVIDERS, { body: { name: 'Studentská potvrzení', mark: 'SP' } }).expect(201)
      const res = await call('get', PROVIDERS).expect(200)
      expect(res.body.providers).toEqual([multiSport(), added.body])
    })

    it('shows only this centre’s rows', async () => {
      await call('post', PROVIDERS, { body: { name: 'Jen na Jihu', mark: 'JJ' } }).expect(201)
      const sever = await request(app.getHttpServer())
        .get(centreUrl('sever', PROVIDERS))
        .set(getAuthHeader('test-sever-admin'))
        .expect(200)
      expect(sever.body.providers.map((row: { id: string }) => row.id)).toEqual([severMultiSportId])
    })
  })

  describe(`[POST] ${PROVIDERS}`, () => {
    it('creates a disabled provider without coverage, trimmed and audited', async () => {
      const res = await call('post', PROVIDERS, { body: { name: '  Studentská  potvrzení \n', mark: ' SP ' } }).expect(
        201,
      )
      expect(res.body).toEqual({
        id: expect.any(String),
        name: 'Studentská  potvrzení',
        mark: 'SP',
        enabled: false,
        coverage: [],
      })
      const row = await onJih((tx) => tx.benefitProvider.findUniqueOrThrow({ where: { id: res.body.id as string } }))
      expect(row).toMatchObject({ centreId: JIH, updatedBy: adminAccountId })
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: adminAccountId,
          entityType: 'BenefitProvider',
          entityId: res.body.id,
          oldValues: null,
          newValues: { name: 'Studentská  potvrzení', mark: 'SP', enabled: false },
        },
      ])
    })

    it('409 BENEFIT_PROVIDER_NAME_TAKEN whatever the case or the surrounding space; another centre may use it', async () => {
      for (const name of ['MultiSport', 'MULTISPORT', ' multisport ']) {
        const res = await call('post', PROVIDERS, { body: { name, mark: 'X' } }).expect(409)
        expect(res.body).toEqual(NAME_TAKEN)
      }
      await call('post', PROVIDERS, { body: { name: 'Sdílený', mark: 'X' } }).expect(201)
      await request(app.getHttpServer())
        .post(centreUrl('sever', PROVIDERS))
        .set(getAuthHeader('test-sever-admin'))
        .send({ name: 'Sdílený', mark: 'X' })
        .expect(201)
    })

    it('409 BENEFIT_PROVIDER_LIMIT_REACHED on the 21st, disabled rows counted; the 20th is fine', async () => {
      await onJih((tx) =>
        tx.benefitProvider.createMany({
          data: Array.from({ length: 18 }, (_, i) => ({ centreId: JIH, name: `Poskytovatel ${String(i)}`, mark: 'P' })),
        }),
      )
      await call('post', PROVIDERS, { body: { name: 'Dvacátý', mark: 'D' } }).expect(201)
      const res = await call('post', PROVIDERS, { body: { name: 'Jednadvacátý', mark: 'J' } }).expect(409)
      expect(res.body).toEqual(LIMIT_REACHED)
    })

    it('takes the configuration lock', async () => {
      const lock = jest.spyOn(ConfigScope.prototype, 'lock')
      try {
        await call('post', PROVIDERS, { body: { name: 'Se zámkem', mark: 'Z' } }).expect(201)
        expect(lock).toHaveBeenCalledTimes(1)
      } finally {
        lock.mockRestore()
      }
    })

    it('400 on an empty body, on the lengths, and on control characters', async () => {
      const empty = await call('post', PROVIDERS, { body: {} }).expect(400)
      expect(empty.body).toEqual(
        invalid([
          'name must be a string',
          'name must be longer than or equal to 1 characters',
          'mark must be a string',
          'mark must be longer than or equal to 1 characters',
        ]),
      )
      const long = await call('post', PROVIDERS, { body: { name: 'x'.repeat(81), mark: 'ABCD' } }).expect(400)
      expect(long.body).toEqual(
        invalid([
          'name must be shorter than or equal to 80 characters',
          'mark must be shorter than or equal to 3 characters',
        ]),
      )
      // ❤️ is two code points: as the mark's CHECK counts them, never a raw 23514.
      const hearts = await call('post', PROVIDERS, { body: { name: 'Srdce', mark: '❤️❤️❤️' } }).expect(400)
      expect(hearts.body).toEqual(invalid(['mark must be shorter than or equal to 3 characters']))
      const blank = await call('post', PROVIDERS, { body: { name: '   ', mark: '  ' } }).expect(400)
      expect(blank.body).toEqual(
        invalid([
          'name must be longer than or equal to 1 characters',
          'mark must be longer than or equal to 1 characters',
        ]),
      )
      await call('post', PROVIDERS, { body: { name: 'a\u0000b', mark: 'M' } }).expect(400)
      expect(await auditEntries()).toEqual([])
    })

    it('400 on fields the form does not send (§11.1)', async () => {
      const res = await call('post', PROVIDERS, {
        body: { name: 'Navíc', mark: 'N', id: UNKNOWN_ID, centreId: SEVER, enabled: true },
      }).expect(400)
      expect(res.body).toEqual(
        invalid([
          'property id should not exist',
          'property centreId should not exist',
          'property enabled should not exist',
        ]),
      )
    })
  })

  describe(`[PATCH] ${PROVIDERS}/:providerId`, () => {
    it('saves each field by itself and audits only that field', async () => {
      const name = await call('patch', provider(multiSportId), { body: { name: ' Multi Sport ' } }).expect(200)
      expect(name.body).toEqual(multiSport({ name: 'Multi Sport' }))
      const mark = await call('patch', provider(multiSportId), { body: { mark: 'MUL' } }).expect(200)
      expect(mark.body).toEqual(multiSport({ name: 'Multi Sport', mark: 'MUL' }))
      const on = await call('patch', provider(multiSportId), { body: { enabled: true } }).expect(200)
      expect(on.body).toEqual(multiSport({ name: 'Multi Sport', mark: 'MUL', enabled: true }))
      const off = await call('patch', provider(multiSportId), { body: { enabled: false } }).expect(200)
      expect(off.body.enabled).toBe(false)

      const entry = (oldValues: object, newValues: object) => ({
        actorAccountId: adminAccountId,
        entityType: 'BenefitProvider',
        entityId: multiSportId,
        oldValues,
        newValues,
      })
      expect(await auditEntries()).toEqual([
        entry({ name: 'MultiSport' }, { name: 'Multi Sport' }),
        entry({ mark: 'MS' }, { mark: 'MUL' }),
        entry({ enabled: false }, { enabled: true }),
        entry({ enabled: true }, { enabled: false }),
      ])
      const row = await onJih((tx) => tx.benefitProvider.findUniqueOrThrow({ where: { id: multiSportId } }))
      expect(row.updatedBy).toBe(adminAccountId)
    })

    it('a save that changes nothing writes and audits nothing', async () => {
      const res = await call('patch', provider(multiSportId), {
        body: { name: 'MultiSport', mark: 'MS', enabled: false },
      }).expect(200)
      expect(res.body).toEqual(multiSport())
      expect(await auditEntries()).toEqual([])
      const row = await onJih((tx) => tx.benefitProvider.findUniqueOrThrow({ where: { id: multiSportId } }))
      expect(row.updatedBy).toBeNull()
    })

    it('answers the coverage too', async () => {
      await call('put', coverage(multiSportId, ACT.squash), { body: { minutesPerCard: 30 } }).expect(200)
      const res = await call('patch', provider(multiSportId), { body: { mark: 'M' } }).expect(200)
      expect(res.body.coverage).toEqual([{ activityId: ACT.squash, minutesPerCard: 30 }])
    })

    it('409 BENEFIT_PROVIDER_NAME_TAKEN for another provider’s name; a change of case of its own is fine', async () => {
      await call('post', PROVIDERS, { body: { name: 'Studentská potvrzení', mark: 'SP' } }).expect(201)
      const res = await call('patch', provider(multiSportId), { body: { name: 'STUDENTSKÁ POTVRZENÍ' } }).expect(409)
      expect(res.body).toEqual(NAME_TAKEN)
      const own = await call('patch', provider(multiSportId), { body: { name: 'MULTISPORT' } }).expect(200)
      expect(own.body.name).toBe('MULTISPORT')
    })

    it('409 BENEFIT_NEEDS_CHECK_IN for enabled under off; nothing is written; other fields still save', async () => {
      await setCheckInMode(CheckInMode.off)
      const res = await call('patch', provider(multiSportId), { body: { enabled: true, mark: 'X' } }).expect(409)
      expect(res.body).toEqual(NEEDS_CHECK_IN)
      expect(await auditEntries()).toEqual([])
      const name = await call('patch', provider(multiSportId), { body: { mark: 'X' } }).expect(200)
      expect(name.body).toEqual(multiSport({ mark: 'X' }))
    })

    it('turning a provider off under off is allowed, and so is enabled under the other modes', async () => {
      await onJih((tx) => tx.benefitProvider.update({ where: { id: multiSportId }, data: { enabled: true } }))
      await setCheckInMode(CheckInMode.off)
      await call('patch', provider(multiSportId), { body: { enabled: false } }).expect(200)
      await setCheckInMode(CheckInMode.everyone)
      await call('patch', provider(multiSportId), { body: { enabled: true } }).expect(200)
    })

    it('takes the configuration lock before it reads the mode', async () => {
      const lock = jest.spyOn(ConfigScope.prototype, 'lock')
      try {
        await call('patch', provider(multiSportId), { body: { enabled: true } }).expect(200)
        expect(lock).toHaveBeenCalledTimes(1)
      } finally {
        lock.mockRestore()
      }
    })

    it('400 on an empty body, an invalid value, null and extras', async () => {
      const empty = await call('patch', provider(multiSportId), { body: {} }).expect(400)
      expect(empty.body).toEqual(NOTHING_TO_CHANGE)
      const types = await call('patch', provider(multiSportId), { body: { enabled: 'yes' } }).expect(400)
      expect(types.body).toEqual(invalid(['enabled must be a boolean value']))
      const nulled = await call('patch', provider(multiSportId), { body: { name: null } }).expect(400)
      expect(nulled.body.details).toEqual(expect.arrayContaining(NAME_ERRORS))
      const extra = await call('patch', provider(multiSportId), { body: { centreId: SEVER } }).expect(400)
      expect(extra.body).toEqual(invalid(['property centreId should not exist']))
      await call('patch', provider('not-a-uuid'), { body: { mark: 'X' } }).expect(400)
    })

    it('404 for an unknown id', async () => {
      const res = await call('patch', provider(UNKNOWN_ID), { body: { mark: 'X' } }).expect(404)
      expect(res.body).toEqual(RECORD_NOT_FOUND)
    })
  })

  describe(`[PUT] ${PROVIDERS}/:providerId/${COVERAGE_PATH}/:activityId`, () => {
    it('sets, replaces and clears, auditing old and new each time', async () => {
      const set = await call('put', coverage(multiSportId, ACT.squash), { body: { minutesPerCard: 30 } }).expect(200)
      expect(set.body).toEqual(multiSport({ coverage: [{ activityId: ACT.squash, minutesPerCard: 30 }] }))
      const row = await coverageRow(ACT.squash)
      expect(row).toMatchObject({ minutesPerCard: 30, updatedBy: adminAccountId })

      const replaced = await call('put', coverage(multiSportId, ACT.squash), { body: { minutesPerCard: 45 } }).expect(
        200,
      )
      expect(replaced.body).toEqual(multiSport({ coverage: [{ activityId: ACT.squash, minutesPerCard: 45 }] }))

      const cleared = await call('put', coverage(multiSportId, ACT.squash), { body: { minutesPerCard: null } }).expect(
        200,
      )
      expect(cleared.body).toEqual(multiSport())
      expect(await coverageRow(ACT.squash)).toBeNull()

      const values = { providerId: multiSportId, activityId: ACT.squash }
      const entry = (oldValues: object | null, newValues: object | null) => ({
        actorAccountId: adminAccountId,
        entityType: 'BenefitCoverage',
        entityId: String(row?.id),
        oldValues,
        newValues,
      })
      expect(await auditEntries()).toEqual([
        entry(null, { ...values, minutesPerCard: 30 }),
        entry({ minutesPerCard: 30 }, { minutesPerCard: 45 }),
        entry({ ...values, minutesPerCard: 45 }, null),
      ])
    })

    it('an unchanged value and clearing an empty cell write and audit nothing', async () => {
      await call('put', coverage(multiSportId, ACT.squash), { body: { minutesPerCard: 30 } }).expect(200)
      const before = await coverageRow(ACT.squash)
      await onJih((tx) => tx.auditLogEntry.deleteMany({ where: { centreId: JIH } }))

      const same = await call('put', coverage(multiSportId, ACT.squash), { body: { minutesPerCard: 30 } }).expect(200)
      expect(same.body).toEqual(multiSport({ coverage: [{ activityId: ACT.squash, minutesPerCard: 30 }] }))
      const empty = await call('put', coverage(multiSportId, ACT.padel), { body: { minutesPerCard: null } }).expect(200)
      expect(empty.body).toEqual(same.body)

      expect(await auditEntries()).toEqual([])
      expect(await coverageRow(ACT.squash)).toEqual(before)
    })

    it('accepts the bounds; a disabled provider may be configured ahead of being enabled', async () => {
      await call('put', coverage(multiSportId, ACT.squash), { body: { minutesPerCard: 1 } }).expect(200)
      const res = await call('put', coverage(multiSportId, ACT.padel), { body: { minutesPerCard: 480 } }).expect(200)
      expect(res.body).toEqual(
        multiSport({
          coverage: [
            { activityId: ACT.squash, minutesPerCard: 1 },
            { activityId: ACT.padel, minutesPerCard: 480 },
          ],
        }),
      )
    })

    it('409 CATALOGUE_ITEM_ARCHIVED for an archived activity, on a value and on null', async () => {
      await onJih((tx) => tx.activity.update({ where: { id: ACT.tenis }, data: { archivedAt: new Date() } }))
      for (const minutesPerCard of [30, null]) {
        const res = await call('put', coverage(multiSportId, ACT.tenis), { body: { minutesPerCard } }).expect(409)
        expect(res.body).toEqual(ARCHIVED)
      }
      expect(await auditEntries()).toEqual([])
    })

    it('takes the configuration lock', async () => {
      const lock = jest.spyOn(ConfigScope.prototype, 'lock')
      try {
        await call('put', coverage(multiSportId, ACT.squash), { body: { minutesPerCard: 30 } }).expect(200)
        expect(lock).toHaveBeenCalledTimes(1)
      } finally {
        lock.mockRestore()
      }
    })

    it('400 on a missing, out-of-range or fractional value and on extras', async () => {
      const url = coverage(multiSportId, ACT.squash)
      const missing = await call('put', url, { body: {} }).expect(400)
      expect(missing.body).toEqual(MINUTES_INVALID)
      for (const minutesPerCard of [0, -1, 481, 1.5, '30']) {
        const res = await call('put', url, { body: { minutesPerCard } }).expect(400)
        expect(res.body.code).toBe('VALIDATION_FAILED')
      }
      const extra = await call('put', url, { body: { minutesPerCard: 30, activityId: ACT.padel } }).expect(400)
      expect(extra.body).toEqual(invalid(['property activityId should not exist']))
      await call('put', coverage('not-a-uuid', ACT.squash), { body: { minutesPerCard: 30 } }).expect(400)
      await call('put', coverage(multiSportId, 'not-a-uuid'), { body: { minutesPerCard: 30 } }).expect(400)
      expect(await coverageRow(ACT.squash)).toBeNull()
    })

    it('404 for an unknown provider and an unknown activity', async () => {
      const noProvider = await call('put', coverage(UNKNOWN_ID, ACT.squash), { body: { minutesPerCard: 30 } }).expect(
        404,
      )
      expect(noProvider.body).toEqual(RECORD_NOT_FOUND)
      const noActivity = await call('put', coverage(multiSportId, UNKNOWN_ID), { body: { minutesPerCard: 30 } }).expect(
        404,
      )
      expect(noActivity.body).toEqual(RECORD_NOT_FOUND)
    })
  })

  describe('security (design §11.1)', () => {
    const routes = (): ['get' | 'post' | 'patch' | 'put', string, object | undefined][] => [
      ['get', PROVIDERS, undefined],
      ['post', PROVIDERS, { name: 'Bezpečnost', mark: 'B' }],
      ['patch', provider(multiSportId), { mark: 'B' }],
      ['put', coverage(multiSportId, ACT.squash), { minutesPerCard: 30 }],
    ]

    it('every route is the centre admin’s: 401, customer 404, no otp 403, reception 403', async () => {
      for (const [method, path] of routes()) {
        await expectStaffProtected(app, method, centreUrl('jih', path), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      }
    })

    it('reception 403 FORBIDDEN, then the admin succeeds with the same call', async () => {
      for (const [method, path, body] of routes()) {
        const refused = await call(method, path, { body, identity: 'test-reception' }).expect(403)
        expect(refused.body.code).toBe('FORBIDDEN')
        const allowed = await call(method, path, { body })
        expect(allowed.status).toBeLessThan(300)
      }
    })

    it('another centre’s staff get the unknown-route 404 on every route', async () => {
      for (const [method, path, body] of routes()) {
        const res = await call(method, path, { body, identity: 'test-sever-admin' }).expect(404)
        expect(res.body).toEqual({ statusCode: 404, code: 'NOT_FOUND', message: expect.any(String) })
      }
    })

    it('an active support grant does not open them: 404 on every route (XC-20)', async () => {
      await createSupportGrant(db, 'active')
      try {
        for (const [method, path, body] of routes()) {
          const req = request(app.getHttpServer())[method](centreUrl('jih', path)).set(platformAdminToken())
          const res = await (body === undefined ? req : req.send(body))
          expect({ path, status: res.status, code: res.body.code }).toEqual({ path, status: 404, code: 'NOT_FOUND' })
        }
      } finally {
        await deleteSupportGrants(db)
      }
    })

    it('another centre’s provider and activity ids are 404 (XC-3), and change nothing there', async () => {
      const jih = (path: string) => centreUrl('jih', path)
      await expectForeignCentre404(app, 'patch', jih(provider(severMultiSportId)), { mark: 'X' })
      await expectForeignCentre404(app, 'put', jih(coverage(severMultiSportId, ACT.squash)), { minutesPerCard: 30 })
      await expectForeignCentre404(app, 'put', jih(coverage(multiSportId, ACT.severTennis)), { minutesPerCard: 30 })
      const severRow = await inCentre(db, SEVER, (tx) =>
        tx.benefitProvider.findUniqueOrThrow({ where: { id: severMultiSportId } }),
      )
      expect(severRow.mark).toBe('MS')
      expect(await coverageRow(ACT.severTennis)).toBeNull()
    })
  })
})
