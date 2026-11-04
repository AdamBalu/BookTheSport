import { INestApplication } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import { randomBytes } from 'node:crypto'
import request from 'supertest'

import { BookingStatus, CheckInMode, FeeKind, GroupJoinRule } from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS, seedPricing } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { BookingModule } from '../../src/booking/booking.module'
import { BOOKING_PATH, RULES_PATH } from '../../src/booking/config'
import { BookingRulesMapper, PolicyWithTiers } from '../../src/booking/rules/booking-rules.mapper'
import { BookingRulesService } from '../../src/booking/rules/booking-rules.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ConfigScope } from '../../src/tenancy/config-scope'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { invalid, UNKNOWN_ID } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { accountIdOf, jihAuditEntries } from '../utils/site.utils'

const RULES = `/${BOOKING_PATH}/${RULES_PATH}`
const JIH = CENTRE_IDS.jih
const ACT = CATALOGUE_IDS.activities
const G = PRICING_IDS.groups

interface Fee {
  feeKind: string
  feeValue: number
}

/** A `SaveBookingRulesDto` as the specs post it. */
interface RulesBody {
  holdMinutes: number
  payLater: { activityIds: string[]; groupIds: string[] }
  cancellation: { refundTarget: string; tiers: (Fee & { beforeStart: number; unit: string })[]; noShow: Fee }
  lateCancel: { count: number; periodDays: number; depositMinor: number }
  courtLimit: { centre: number; groups: { groupId: string; limit: number }[] }
}

/** The check-in settings every centre starts with (check-in design §3.1). */
const DEFAULT_CHECK_IN = { mode: 'when_needed', selfCheckIn: false, kiosks: [], offBlockedByBenefit: false }

/** The court limit every centre starts with (§18.2): 4 courts, no group override. */
const DEFAULT_COURT_LIMIT = { centre: 4, groups: [] }

/** The rules every centre starts with (`defaultBookingRows`): nothing charged, nothing blocked. */
const DEFAULT_BODY: RulesBody = {
  holdMinutes: 15,
  payLater: { activityIds: [], groupIds: [] },
  cancellation: { refundTarget: 'credit', tiers: [], noShow: { feeKind: 'percent', feeValue: 0 } },
  lateCancel: { count: 0, periodDays: 90, depositMinor: 0 },
  courtLimit: DEFAULT_COURT_LIMIT,
}

/** jih's rules as the mockup draws them (design §10), the tiers in a scrambled order. */
const JIH_BODY: RulesBody = {
  holdMinutes: 15,
  payLater: { activityIds: [ACT.beach, ACT.tenis], groupIds: [G.vsLiga, G.clenove] },
  cancellation: {
    refundTarget: 'credit',
    tiers: [
      { beforeStart: 12, unit: 'hours', feeKind: 'percent', feeValue: 5000 },
      { beforeStart: 6, unit: 'hours', feeKind: 'percent', feeValue: 7500 },
      { beforeStart: 1, unit: 'days', feeKind: 'percent', feeValue: 2500 },
    ],
    noShow: { feeKind: 'percent', feeValue: 10_000 },
  },
  lateCancel: { count: 2, periodDays: 90, depositMinor: 100_000 },
  courtLimit: DEFAULT_COURT_LIMIT,
}

const JIH_TIERS_DTO = [
  { beforeStart: 1, unit: 'days', feeKind: 'percent', feeValue: 2500 },
  { beforeStart: 12, unit: 'hours', feeKind: 'percent', feeValue: 5000 },
  { beforeStart: 6, unit: 'hours', feeKind: 'percent', feeValue: 7500 },
]

/** JIH_BODY as the api answers it: items by sort order, tiers by threshold descending. */
const JIH_ANSWERED: RulesBody = {
  ...JIH_BODY,
  payLater: { activityIds: [ACT.tenis, ACT.beach], groupIds: [G.clenove, G.vsLiga] },
  cancellation: { ...JIH_BODY.cancellation, tiers: JIH_TIERS_DTO },
}

const conflict = (code: string, message: string) => ({ statusCode: 409, code, message })
const invalidTiers = (message: string, details?: string[]) => ({
  statusCode: 400,
  code: 'INVALID_CANCELLATION_TIERS',
  message,
  ...(details ? { details } : {}),
})

/**
 * Customer-booking design §2.4–2.6, §4, §5.5 (T4): `GET` / `PUT /booking/rules` on jih from its default rules. Each test
 * starts from the defaults with the first policy version current, no pay-later flags and an empty audit log.
 */
describe('BookingRulesController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let basePolicyId: string
  let defaultGroupId: string
  let severDefaultGroupId: string
  let adminAccountId: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)

  const call = (
    method: 'get' | 'put',
    { body, identity = 'test-centre-admin' }: { body?: object; identity?: TestUsername } = {},
  ) => {
    const req = request(app.getHttpServer())[method](centreUrl('jih', RULES)).set(getAuthHeader(identity))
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

  const policies = () =>
    onJih((tx) =>
      tx.cancellationPolicy.findMany({
        where: { centreId: JIH },
        orderBy: { createdAt: 'asc' },
        select: { id: true, supersedesId: true, archivedAt: true, updatedBy: true },
      }),
    )

  /** The whole answer for `body`, with the current policy id. */
  const rulesOf = (body: RulesBody, policyId: string, extra: { trustedProfileCount?: number } = {}) => ({
    currency: 'CZK',
    holdMinutes: body.holdMinutes,
    payLater: { ...body.payLater, trustedProfileCount: extra.trustedProfileCount ?? 0 },
    cancellation: { policyId, refundTargets: ['credit'], ...body.cancellation },
    lateCancel: body.lateCancel,
    courtLimit: body.courtLimit,
    checkIn: DEFAULT_CHECK_IN,
    reminderLeadHours: 24,
    topUpRule: { mode: 'off', amountMinor: 0, available: true },
  })

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    adminAccountId = await accountIdOf(db, 'test-centre-admin')
    basePolicyId = (
      await onJih((tx) =>
        tx.cancellationPolicy.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null }, select: { id: true } }),
      )
    ).id
    // The owner bypasses row level security in PGlite: owner reads name the centre.
    const defaultGroupOf = (centreId: string) => ({
      where: { centreId, joinRule: GroupJoinRule.automatic },
      select: { id: true },
    })
    defaultGroupId = (await onJih((tx) => tx.customerGroup.findFirstOrThrow(defaultGroupOf(JIH)))).id
    severDefaultGroupId = (
      await inCentre(db, CENTRE_IDS.sever, (tx) => tx.customerGroup.findFirstOrThrow(defaultGroupOf(CENTRE_IDS.sever)))
    ).id
  })

  beforeEach(async () => {
    await onJih(async (tx) => {
      await tx.centreSettings.update({
        where: { centreId: JIH },
        data: {
          holdMinutes: 15,
          lateCancelLimitCount: 0,
          lateCancelPeriodDays: 90,
          lateCancelDepositMinor: 0,
          maxCourtsAtOnce: 4,
          checkInMode: CheckInMode.when_needed,
          selfCheckInEnabled: false,
          reminderLeadHours: 24,
        },
      })
      const centreId = JIH
      const others = { centreId, id: { not: basePolicyId } }
      await tx.benefitCardUse.deleteMany({ where: { centreId } })
      await tx.benefitProvider.updateMany({ where: { centreId }, data: { enabled: false } })
      await tx.booking.deleteMany({ where: { centreId } })
      await tx.order.deleteMany({ where: { centreId } })
      await tx.cancellationTier.deleteMany({ where: { centreId, policyId: { not: basePolicyId } } })
      await tx.cancellationPolicy.updateMany({ where: others, data: { supersedesId: null } })
      await tx.cancellationPolicy.deleteMany({ where: others })
      await tx.cancellationPolicy.update({ where: { id: basePolicyId }, data: { archivedAt: null } })
      await tx.activity.updateMany({ where: { centreId }, data: { payLaterAllowed: false, archivedAt: null } })
      await tx.customerGroup.updateMany({
        where: { centreId },
        data: { payLaterAllowed: false, maxCourtsAtOnce: null, archivedAt: null },
      })
      await tx.customerProfile.updateMany({ where: { centreId }, data: { trustedPayLater: false } })
      await tx.auditLogEntry.deleteMany({ where: { centreId } })
    })
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[GET] ${RULES}`, () => {
    it('answers the default rules to reception: no tiers, a 0 % no-show fee, the repeat-canceller rule off', async () => {
      const res = await call('get', { identity: 'test-reception' }).expect(200)
      expect(res.body).toEqual(rulesOf(DEFAULT_BODY, basePolicyId))
    })

    it('lists the live pay-later items by sort order, the trusted count and the tiers by threshold descending', async () => {
      await call('put', { body: JIH_BODY }).expect(200)
      await onJih(async (tx) => {
        await tx.customerProfile.update({ where: { id: PEOPLE_IDS.jihTrusted }, data: { trustedPayLater: true } })
        // A deleted profile keeps its trust flag but is not counted.
        const at = new Date()
        await tx.customerProfile.create({
          data: { centreId: CENTRE_IDS.jih, language: 'cs', trustedPayLater: true, deletedAt: at, anonymisedAt: at },
        })
        // An archived activity keeps its flag for a restore, but is not listed.
        await tx.activity.update({ where: { id: ACT.padel }, data: { payLaterAllowed: true, archivedAt: new Date() } })
      })
      const [current] = (await policies()).filter((policy) => policy.archivedAt === null)
      const res = await call('get', { identity: 'test-reception' }).expect(200)
      expect(res.body).toEqual(rulesOf(JIH_ANSWERED, current?.id ?? '', { trustedProfileCount: 1 }))
    })

    it('is staff-only: reception may read (no otp → 403, customers and other centres → 404)', async () => {
      await expectStaffProtected(app, 'get', centreUrl('jih', RULES), { minRole: StaffRoleEnum.RECEPTION })
      const foreign = await call('get', { identity: 'test-sever-admin' }).expect(404)
      expect(foreign.body.code).toBe('NOT_FOUND')
    })
  })

  describe(`[PUT] ${RULES}`, () => {
    it('saves the rules, supersedes the policy and audits every changed field once', async () => {
      const res = await call('put', { body: JIH_BODY }).expect(200)
      const [base, created] = await policies()
      expect(base).toEqual({
        id: basePolicyId,
        supersedesId: null,
        archivedAt: expect.any(Date),
        updatedBy: adminAccountId,
      })
      expect(created).toEqual({
        id: expect.any(String),
        supersedesId: basePolicyId,
        archivedAt: null,
        updatedBy: adminAccountId,
      })
      const newId = created?.id ?? ''
      expect(res.body).toEqual(rulesOf(JIH_ANSWERED, newId))
      const settings = await onJih((tx) => tx.centreSettings.findUniqueOrThrow({ where: { centreId: JIH } }))
      expect(settings.updatedBy).toBe(adminAccountId)
      const flip = (entityType: string, entityId: string) => ({
        actorAccountId: adminAccountId,
        entityType,
        entityId,
        oldValues: { payLaterAllowed: false },
        newValues: { payLaterAllowed: true },
      })
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: adminAccountId,
          entityType: 'CentreSettings',
          entityId: settings.id,
          oldValues: { lateCancelLimitCount: 0, lateCancelDepositMinor: 0 },
          newValues: { lateCancelLimitCount: 2, lateCancelDepositMinor: 100_000 },
        },
        flip('Activity', ACT.tenis),
        flip('Activity', ACT.beach),
        flip('CustomerGroup', G.clenove),
        flip('CustomerGroup', G.vsLiga),
        {
          actorAccountId: adminAccountId,
          entityType: 'CancellationPolicy',
          entityId: basePolicyId,
          oldValues: { archivedAt: null },
          newValues: { archivedAt: base?.archivedAt?.toISOString() },
        },
        {
          actorAccountId: adminAccountId,
          entityType: 'CancellationPolicy',
          entityId: newId,
          oldValues: null,
          newValues: {
            supersedesId: basePolicyId,
            refundTarget: 'credit',
            tiers: JIH_TIERS_DTO,
            noShow: { feeKind: 'percent', feeValue: 10_000 },
          },
        },
      ])
    })

    it('a save of the same rules writes and audits nothing and keeps the policy', async () => {
      await call('put', { body: JIH_BODY }).expect(200)
      const before = await policies()
      await onJih((tx) => tx.auditLogEntry.deleteMany({ where: { centreId: JIH } }))
      // The tiers in yet another order are the same content.
      const reordered = {
        ...JIH_BODY,
        cancellation: { ...JIH_BODY.cancellation, tiers: [...JIH_BODY.cancellation.tiers].reverse() },
      }
      await call('put', { body: reordered }).expect(200)
      expect(await policies()).toEqual(before)
      expect(await auditEntries()).toEqual([])
    })

    it('a hold-time change alone is one settings entry and no new policy version', async () => {
      const settings = await onJih((tx) => tx.centreSettings.findUniqueOrThrow({ where: { centreId: JIH } }))
      const res = await call('put', { body: { ...DEFAULT_BODY, holdMinutes: 5 } }).expect(200)
      expect(res.body).toEqual(rulesOf({ ...DEFAULT_BODY, holdMinutes: 5 }, basePolicyId))
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: adminAccountId,
          entityType: 'CentreSettings',
          entityId: settings.id,
          oldValues: { holdMinutes: 15 },
          newValues: { holdMinutes: 5 },
        },
      ])
    })

    it('a no-show fee change supersedes the policy while an existing booking keeps its version (XC-26)', async () => {
      const booking = await onJih(async (tx) => {
        const order = await tx.order.create({
          data: { centreId: JIH, customerProfileId: PEOPLE_IDS.jihCustomer, currency: 'CZK' },
        })
        return tx.booking.create({
          data: {
            centreId: JIH,
            resourceId: CATALOGUE_IDS.resources.squashKurt4,
            activityId: ACT.squash,
            orderId: order.id,
            bookerProfileId: PEOPLE_IDS.jihCustomer,
            cancellationPolicyId: basePolicyId,
            status: BookingStatus.confirmed_unpaid,
            source: 'online',
            startsAt: new Date('2027-01-04T17:00:00Z'),
            endsAt: new Date('2027-01-04T18:00:00Z'),
            qrToken: randomBytes(32).toString('base64url'),
          },
          select: { id: true },
        })
      })
      const body = {
        ...DEFAULT_BODY,
        cancellation: { ...DEFAULT_BODY.cancellation, noShow: { feeKind: 'fixed', feeValue: 20_000 } },
      }
      const res = await call('put', { body }).expect(200)
      expect(res.body.cancellation.policyId).not.toBe(basePolicyId)
      expect(res.body.cancellation.noShow).toEqual({ feeKind: 'fixed', feeValue: 20_000 })
      const kept = await onJih((tx) =>
        tx.booking.findUniqueOrThrow({ where: { id: booking.id }, select: { cancellationPolicyId: true } }),
      )
      expect(kept.cancellationPolicyId).toBe(basePolicyId)
      expect((await auditEntries()).map(({ entityType, entityId }) => [entityType, entityId])).toEqual([
        ['CancellationPolicy', basePolicyId],
        ['CancellationPolicy', res.body.cancellation.policyId],
      ])
    })

    it('an empty tier list removes every tier (cancelling is free until the start)', async () => {
      await call('put', { body: JIH_BODY }).expect(200)
      const body = { ...JIH_BODY, cancellation: { ...JIH_BODY.cancellation, tiers: [] } }
      const res = await call('put', { body }).expect(200)
      expect(res.body.cancellation.tiers).toEqual([])
      expect((await policies()).filter((policy) => policy.archivedAt === null)).toHaveLength(1)
    })

    it('count 0 turns the repeat-canceller rule off and keeps its period and deposit (G29)', async () => {
      await call('put', { body: JIH_BODY }).expect(200)
      const body = { ...JIH_BODY, lateCancel: { count: 0, periodDays: 90, depositMinor: 100_000 } }
      const res = await call('put', { body }).expect(200)
      expect(res.body.lateCancel).toEqual({ count: 0, periodDays: 90, depositMinor: 100_000 })
    })

    it('a rule that is on needs a deposit above 0; with count 0 a 0 deposit is accepted', async () => {
      const res = await call('put', {
        body: { ...DEFAULT_BODY, lateCancel: { count: 2, periodDays: 90, depositMinor: 0 } },
      }).expect(400)
      expect(res.body).toEqual(
        invalid([
          'lateCancel.depositMinor must be greater than 0 while the rule is on: set a deposit, or set count to 0 to turn the rule off.',
        ]),
      )
      expect(await auditEntries()).toEqual([])
      await call('put', { body: DEFAULT_BODY }).expect(200)
    })

    it('an empty list clears pay later on every live item; an archived one keeps its flag', async () => {
      await call('put', { body: JIH_BODY }).expect(200)
      await onJih(async (tx) => {
        await tx.activity.update({ where: { id: ACT.beach }, data: { archivedAt: new Date() } })
        await tx.auditLogEntry.deleteMany({ where: { centreId: JIH } })
      })
      const res = await call('put', { body: DEFAULT_BODY }).expect(200)
      expect(res.body.payLater).toEqual({ activityIds: [], groupIds: [], trustedProfileCount: 0 })
      const beach = await onJih((tx) =>
        tx.activity.findUniqueOrThrow({ where: { id: ACT.beach }, select: { payLaterAllowed: true } }),
      )
      expect(beach.payLaterAllowed).toBe(true)
      const cleared = (entityType: string, entityId: string) => ({
        actorAccountId: adminAccountId,
        entityType,
        entityId,
        oldValues: { payLaterAllowed: true },
        newValues: { payLaterAllowed: false },
      })
      const flips = (await auditEntries()).filter(({ entityType }) =>
        ['Activity', 'CustomerGroup'].includes(entityType),
      )
      expect(flips).toEqual([
        cleared('Activity', ACT.tenis),
        cleared('CustomerGroup', G.clenove),
        cleared('CustomerGroup', G.vsLiga),
      ])
    })

    it('400 on an empty body with every message', async () => {
      const res = await call('put', { body: {} }).expect(400)
      expect(res.body).toEqual(
        invalid([
          'holdMinutes must not be greater than 60',
          'holdMinutes must not be less than 5',
          'holdMinutes must be an integer number',
          'payLater must be an object',
          'cancellation must be an object',
          'lateCancel must be an object',
        ]),
      )
    })

    it('400 on fields the form does not save, at every level', async () => {
      const body = {
        ...JIH_BODY,
        currency: 'CZK',
        payLater: { ...JIH_BODY.payLater, trustedProfileCount: 3 },
        cancellation: { ...JIH_BODY.cancellation, policyId: basePolicyId, refundTargets: ['credit'] },
      }
      const res = await call('put', { body }).expect(400)
      expect(res.body).toEqual(
        invalid([
          'property currency should not exist',
          'payLater.property trustedProfileCount should not exist',
          'cancellation.property policyId should not exist',
          'cancellation.property refundTargets should not exist',
        ]),
      )
    })

    it('400 on out-of-range values', async () => {
      const body = {
        holdMinutes: 61,
        payLater: { activityIds: ['not-a-uuid', ACT.tenis, ACT.tenis], groupIds: [] },
        cancellation: {
          refundTarget: 'cash',
          tiers: [{ beforeStart: 0, unit: 'weeks', feeKind: 'percent', feeValue: -1 }],
          noShow: { feeKind: 'fixed', feeValue: 10_000_001 },
        },
        lateCancel: { count: 21, periodDays: 0, depositMinor: 10_000_001 },
        courtLimit: { centre: 9, groups: [{ groupId: 'nope', limit: 0 }] },
      }
      const res = await call('put', { body }).expect(400)
      expect(res.body).toEqual(
        invalid([
          'holdMinutes must not be greater than 60',
          "payLater.All activityIds's elements must be unique",
          'payLater.each value in activityIds must be a UUID',
          'cancellation.refundTarget must be one of the following values: credit, original_method',
          'cancellation.tiers.0.beforeStart must not be less than 1',
          'cancellation.tiers.0.unit must be one of the following values: minutes, hours, days',
          'cancellation.tiers.0.feeValue must not be less than 0',
          'cancellation.noShow.feeValue must not be greater than 10000000',
          'lateCancel.count must not be greater than 20',
          'lateCancel.periodDays must not be less than 1',
          'lateCancel.depositMinor must not be greater than 10000000',
          'courtLimit.centre must not be greater than 8',
          'courtLimit.groups.0.groupId must be a UUID',
          'courtLimit.groups.0.limit must not be less than 1',
        ]),
      )
    })

    it('400 on more than 10 tiers', async () => {
      const tiers = Array.from({ length: 11 }, (_, i) => ({
        beforeStart: i + 1,
        unit: 'hours',
        feeKind: 'percent',
        feeValue: 0,
      }))
      const res = await call('put', {
        body: { ...DEFAULT_BODY, cancellation: { ...DEFAULT_BODY.cancellation, tiers } },
      }).expect(400)
      expect(res.body).toEqual(invalid(['cancellation.tiers must contain no more than 10 elements']))
    })

    it('400 INVALID_CANCELLATION_TIERS names every tier sharing a threshold, across units (G28); nothing is written', async () => {
      const tiers = [
        { beforeStart: 24, unit: 'hours', feeKind: 'percent', feeValue: 2500 },
        { beforeStart: 12, unit: 'hours', feeKind: 'percent', feeValue: 5000 },
        { beforeStart: 1, unit: 'days', feeKind: 'percent', feeValue: 3000 },
        { beforeStart: 720, unit: 'minutes', feeKind: 'fixed', feeValue: 10_000 },
      ]
      const res = await call('put', {
        body: { ...JIH_BODY, cancellation: { ...JIH_BODY.cancellation, tiers } },
      }).expect(400)
      expect(res.body).toEqual(invalidTiers('Cancellation tiers share a threshold.', ['0', '1', '2', '3']))
      expect(await auditEntries()).toEqual([])
      expect(await policies()).toHaveLength(1)
    })

    it('400 INVALID_CANCELLATION_TIERS on a percentage above 100 %, naming each tier and the no-show row', async () => {
      const over = { feeKind: 'percent', feeValue: 10_001 }
      const tiers = [
        { beforeStart: 24, unit: 'hours', ...over },
        { beforeStart: 12, unit: 'hours', feeKind: 'percent', feeValue: 10_000 },
        { beforeStart: 6, unit: 'hours', ...over },
      ]
      const onTiers = { ...DEFAULT_BODY, cancellation: { ...DEFAULT_BODY.cancellation, tiers } }
      const onNoShow = { ...DEFAULT_BODY, cancellation: { ...DEFAULT_BODY.cancellation, noShow: over } }
      const onBoth = { ...DEFAULT_BODY, cancellation: { ...DEFAULT_BODY.cancellation, tiers, noShow: over } }
      const message = 'A percentage fee must be between 0 and 100 %.'
      for (const [body, details] of [
        [onTiers, ['0', '2']],
        [onNoShow, ['noShow']],
        [onBoth, ['0', '2', 'noShow']],
      ] as const) {
        const res = await call('put', { body }).expect(400)
        expect(res.body).toEqual(invalidTiers(message, [...details]))
      }
      expect(await auditEntries()).toEqual([])
    })

    it('400 on 51 pay-later ids and on a threshold of 10 001', async () => {
      const activityIds = Array.from({ length: 51 }, (_, i) => `ca7a0000-0000-4000-8000-${String(i).padStart(12, '0')}`)
      const tier = { beforeStart: 10_001, unit: 'minutes', feeKind: 'percent', feeValue: 0 }
      const body = {
        ...DEFAULT_BODY,
        payLater: { activityIds, groupIds: [] },
        cancellation: { ...DEFAULT_BODY.cancellation, tiers: [tier] },
      }
      const res = await call('put', { body }).expect(400)
      expect(res.body).toEqual(
        invalid([
          'payLater.activityIds must contain no more than 50 elements',
          'cancellation.tiers.0.beforeStart must not be greater than 10000',
        ]),
      )
    })

    it('a count that is not an integer reports the count alone, not the deposit', async () => {
      const res = await call('put', {
        body: { ...DEFAULT_BODY, lateCancel: { count: 1.5, periodDays: 90, depositMinor: 0 } },
      }).expect(400)
      expect(res.body).toEqual(invalid(['lateCancel.count must be an integer number']))
    })

    it('409 CONFLICT when a concurrent save slipped past the lock and made its version current first; nothing is written', async () => {
      const scope = app.select(BookingModule).get(ConfigScope, { strict: true })
      const mapper = app.get(BookingRulesMapper)
      const service = app.get<BookingRulesService, { currentPolicy: () => Promise<PolicyWithTiers> }>(
        BookingRulesService,
      )
      const txHost = app.get<TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>>(TransactionHost)
      const currentPolicy = service.currentPolicy.bind(service)
      jest.spyOn(scope, 'lock').mockResolvedValue()
      // Right after this save read the current version, the "other" save archives it and makes its own one current.
      jest.spyOn(service, 'currentPolicy').mockImplementationOnce(async () => {
        const stale = await currentPolicy()
        await txHost.tx.cancellationPolicy.update({ where: { id: stale.id }, data: { archivedAt: new Date() } })
        await txHost.tx.cancellationPolicy.create({
          data: mapper.createCancellationPolicyFromDto(
            { ...mapper.mapPolicyToContent(stale), noShow: { feeKind: FeeKind.fixed, feeValue: 1 } },
            { centreId: JIH, supersedesId: stale.id, updatedBy: adminAccountId },
          ),
        })
        return stale
      })
      try {
        const settingsBefore = await onJih((tx) => tx.centreSettings.findUniqueOrThrow({ where: { centreId: JIH } }))
        const res = await call('put', { body: JIH_BODY }).expect(409)
        expect(res.body).toEqual(
          conflict('CONFLICT', 'The booking rules were saved concurrently; reload and try again.'),
        )
        expect(await policies()).toEqual([
          { id: basePolicyId, supersedesId: null, archivedAt: null, updatedBy: expect.any(String) },
        ])
        expect(await auditEntries()).toEqual([])
        expect(await onJih((tx) => tx.centreSettings.findUniqueOrThrow({ where: { centreId: JIH } }))).toEqual(
          settingsBefore,
        )
        const flagged = await onJih((tx) => tx.activity.count({ where: { centreId: JIH, payLaterAllowed: true } }))
        expect(flagged).toBe(0)
      } finally {
        jest.restoreAllMocks()
      }
    })

    it('409 REFUND_TARGET_UNAVAILABLE for the original payment method (G30)', async () => {
      const body = { ...DEFAULT_BODY, cancellation: { ...DEFAULT_BODY.cancellation, refundTarget: 'original_method' } }
      const res = await call('put', { body }).expect(409)
      expect(res.body).toEqual(
        conflict(
          'REFUND_TARGET_UNAVAILABLE',
          'Refunds to the original payment method are available once online payments are enabled.',
        ),
      )
    })

    it('takes the original payment method once the centre has an active gateway account (payments design §4)', async () => {
      const body = { ...DEFAULT_BODY, cancellation: { ...DEFAULT_BODY.cancellation, refundTarget: 'original_method' } }
      const { id } = await onJih((tx) =>
        tx.paymentGatewayAccount.create({
          data: {
            centreId: JIH,
            provider: 'comgate',
            merchantId: 'fake-merchant-1',
            secretCiphertext: Buffer.from('x'),
            keyRef: 'test',
          },
          select: { id: true },
        }),
      )
      try {
        const res = await call('put', { body }).expect(200)
        expect(res.body.cancellation.refundTarget).toBe('original_method')
        await call('put', { body: DEFAULT_BODY }).expect(200)
      } finally {
        await onJih((tx) => tx.paymentGatewayAccount.delete({ where: { id } }))
      }
    })

    it('404 for unknown and foreign activity and group ids (XC-3)', async () => {
      const url = centreUrl('jih', RULES)
      const withIds = (activityIds: string[], groupIds: string[]) => ({
        ...DEFAULT_BODY,
        payLater: { activityIds, groupIds },
      })
      await expectForeignCentre404(app, 'put', url, withIds([ACT.severTennis], []))
      await expectForeignCentre404(app, 'put', url, withIds([], [severDefaultGroupId]))
      const unknownActivity = await call('put', { body: withIds([UNKNOWN_ID], []) }).expect(404)
      expect(unknownActivity.body).toEqual({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'The activity was not found.',
      })
      const unknownGroup = await call('put', { body: withIds([], [UNKNOWN_ID]) }).expect(404)
      expect(unknownGroup.body).toEqual({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'The customer group was not found.',
      })
    })

    it('409 for an archived activity, an archived group and the default group', async () => {
      await onJih(async (tx) => {
        await tx.activity.update({ where: { id: ACT.padel }, data: { archivedAt: new Date() } })
        await tx.customerGroup.update({ where: { id: G.seniori }, data: { archivedAt: new Date() } })
      })
      const withIds = (activityIds: string[], groupIds: string[]) => ({
        ...DEFAULT_BODY,
        payLater: { activityIds, groupIds },
      })
      const archivedActivity = await call('put', { body: withIds([ACT.padel], []) }).expect(409)
      expect(archivedActivity.body).toEqual(
        conflict('CATALOGUE_ITEM_ARCHIVED', 'An archived activity cannot offer pay later.'),
      )
      const archivedGroup = await call('put', { body: withIds([], [G.seniori]) }).expect(409)
      expect(archivedGroup.body).toEqual(
        conflict('CUSTOMER_GROUP_ARCHIVED', 'An archived customer group cannot offer pay later.'),
      )
      const everyone = await call('put', { body: withIds([], [defaultGroupId]) }).expect(409)
      expect(everyone.body).toEqual(
        conflict(
          'DEFAULT_GROUP_LOCKED',
          'Pay later for everyone is set per activity, not on the default customer group.',
        ),
      )
      expect(await auditEntries()).toEqual([])
    })

    describe('court limit (design §18.2)', () => {
      const withLimit = (centre: number, groups: { groupId: string; limit: number }[]) => ({
        ...DEFAULT_BODY,
        courtLimit: { centre, groups },
      })

      it('saves the centre value and the group overrides, lists them by sort order and audits each change', async () => {
        const res = await call('put', {
          body: withLimit(2, [
            { groupId: G.clenove, limit: 4 },
            { groupId: G.studenti, limit: 3 },
          ]),
        }).expect(200)
        expect(res.body.courtLimit).toEqual({
          centre: 2,
          groups: [
            { groupId: G.studenti, limit: 3 },
            { groupId: G.clenove, limit: 4 },
          ],
        })
        const settings = await onJih((tx) => tx.centreSettings.findUniqueOrThrow({ where: { centreId: JIH } }))
        const group = (entityId: string, newValue: number | null, oldValue: number | null = null) => ({
          actorAccountId: adminAccountId,
          entityType: 'CustomerGroup',
          entityId,
          oldValues: { maxCourtsAtOnce: oldValue },
          newValues: { maxCourtsAtOnce: newValue },
        })
        expect(await auditEntries()).toEqual([
          {
            actorAccountId: adminAccountId,
            entityType: 'CentreSettings',
            entityId: settings.id,
            oldValues: { maxCourtsAtOnce: 4 },
            newValues: { maxCourtsAtOnce: 2 },
          },
          group(G.studenti, 3),
          group(G.clenove, 4),
        ])
        const stored = await onJih((tx) =>
          tx.customerGroup.findUniqueOrThrow({ where: { id: G.clenove }, select: { updatedBy: true } }),
        )
        expect(stored.updatedBy).toBe(adminAccountId)
        // A group left out loses its override; an unchanged one writes nothing.
        await onJih((tx) => tx.auditLogEntry.deleteMany({ where: { centreId: JIH } }))
        const again = await call('put', { body: withLimit(2, [{ groupId: G.clenove, limit: 4 }]) }).expect(200)
        expect(again.body.courtLimit).toEqual({ centre: 2, groups: [{ groupId: G.clenove, limit: 4 }] })
        expect(await auditEntries()).toEqual([group(G.studenti, null, 3)])
      })

      it('keeps the court limit when the form leaves courtLimit out (a form without the card keeps saving)', async () => {
        await call('put', { body: withLimit(2, [{ groupId: G.clenove, limit: 4 }]) }).expect(200)
        await onJih((tx) => tx.auditLogEntry.deleteMany({ where: { centreId: JIH } }))
        const { courtLimit: _courtLimit, ...withoutCard } = { ...DEFAULT_BODY, holdMinutes: 20 }
        const res = await call('put', { body: withoutCard }).expect(200)
        expect(res.body.courtLimit).toEqual({ centre: 2, groups: [{ groupId: G.clenove, limit: 4 }] })
        expect((await auditEntries()).map((entry) => entry.newValues)).toEqual([{ holdMinutes: 20 }])
      })

      it('400 INVALID_COURT_LIMIT for an override not above the centre value, naming the rows; nothing is written', async () => {
        const res = await call('put', {
          body: withLimit(3, [
            { groupId: G.clenove, limit: 4 },
            { groupId: G.studenti, limit: 3 },
            { groupId: G.vsLiga, limit: 1 },
          ]),
        }).expect(400)
        expect(res.body).toEqual({
          statusCode: 400,
          code: 'INVALID_COURT_LIMIT',
          message: "A group's court limit must be above the centre's.",
          details: ['1', '2'],
        })
        const dup = await call('put', {
          body: withLimit(2, [
            { groupId: G.clenove, limit: 4 },
            { groupId: G.clenove.toUpperCase(), limit: 5 },
          ]),
        }).expect(400)
        expect(dup.body).toEqual(invalid(["courtLimit.All groups's elements must be unique"]))
        expect(await auditEntries()).toEqual([])
      })

      it('404 for an unknown or foreign group; 409 for an archived group and the default group', async () => {
        await expectForeignCentre404(
          app,
          'put',
          centreUrl('jih', RULES),
          withLimit(2, [{ groupId: severDefaultGroupId, limit: 3 }]),
        )
        const unknown = await call('put', { body: withLimit(2, [{ groupId: UNKNOWN_ID, limit: 3 }]) }).expect(404)
        expect(unknown.body).toEqual({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'The customer group was not found.',
        })
        await onJih((tx) => tx.customerGroup.update({ where: { id: G.seniori }, data: { archivedAt: new Date() } }))
        const archived = await call('put', { body: withLimit(2, [{ groupId: G.seniori, limit: 3 }]) }).expect(409)
        expect(archived.body).toEqual(
          conflict('CUSTOMER_GROUP_ARCHIVED', 'An archived customer group cannot allow more courts at once.'),
        )
        const everyone = await call('put', { body: withLimit(2, [{ groupId: defaultGroupId, limit: 3 }]) }).expect(409)
        expect(everyone.body).toEqual(
          conflict(
            'DEFAULT_GROUP_LOCKED',
            "The centre's court limit applies to everyone; set it there, not on the default customer group.",
          ),
        )
        expect(await auditEntries()).toEqual([])
      })
    })

    describe('check-in settings (check-in design §4.2, §5.6)', () => {
      const withCheckIn = (checkIn: object) => ({ ...DEFAULT_BODY, checkIn })

      it('saves the mode and the toggle, audits only the changed fields and answers no-store', async () => {
        const res = await call('put', { body: withCheckIn({ mode: 'everyone', selfCheckIn: true }) }).expect(200)
        expect(res.body.checkIn).toEqual({
          mode: 'everyone',
          selfCheckIn: true,
          kiosks: [],
          offBlockedByBenefit: false,
        })
        expect(res.headers['cache-control']).toBe('no-store')
        const settings = await onJih((tx) => tx.centreSettings.findUniqueOrThrow({ where: { centreId: JIH } }))
        expect(settings).toEqual(
          expect.objectContaining({
            checkInMode: 'everyone',
            selfCheckInEnabled: true,
            updatedBy: adminAccountId,
          }),
        )
        const entry = {
          actorAccountId: adminAccountId,
          entityType: 'CentreSettings',
          entityId: settings.id,
        }
        expect(await auditEntries()).toEqual([
          {
            ...entry,
            oldValues: { checkInMode: 'when_needed', selfCheckInEnabled: false },
            newValues: { checkInMode: 'everyone', selfCheckInEnabled: true },
          },
        ])
        // One field changing audits that field alone; the same values again audit nothing.
        await onJih((tx) => tx.auditLogEntry.deleteMany({ where: { centreId: JIH } }))
        await call('put', { body: withCheckIn({ mode: 'everyone', selfCheckIn: false }) }).expect(200)
        await call('put', { body: withCheckIn({ mode: 'everyone', selfCheckIn: false }) }).expect(200)
        expect(await auditEntries()).toEqual([
          { ...entry, oldValues: { selfCheckInEnabled: true }, newValues: { selfCheckInEnabled: false } },
        ])
      })

      it('keeps the settings when the form leaves checkIn out (the rules form saves as before)', async () => {
        await call('put', { body: withCheckIn({ mode: 'everyone', selfCheckIn: true }) }).expect(200)
        await onJih((tx) => tx.auditLogEntry.deleteMany({ where: { centreId: JIH } }))
        const res = await call('put', { body: { ...DEFAULT_BODY, holdMinutes: 20 } }).expect(200)
        expect(res.body.checkIn).toEqual({
          mode: 'everyone',
          selfCheckIn: true,
          kiosks: [],
          offBlockedByBenefit: false,
        })
        expect((await auditEntries()).map((entry) => entry.newValues)).toEqual([{ holdMinutes: 20 }])
      })

      it('400 on the mode off with self check-in on, on what the card does not save and on wrong types', async () => {
        const off = await call('put', { body: withCheckIn({ mode: 'off', selfCheckIn: true }) }).expect(400)
        expect(off.body).toEqual(invalid(['checkIn.selfCheckIn must be false while the check-in mode is off.']))
        const extra = await call('put', {
          body: withCheckIn({ mode: 'everyone', selfCheckIn: true, kiosks: [] }),
        }).expect(400)
        expect(extra.body).toEqual(invalid(['checkIn.property kiosks should not exist']))
        const wrong = await call('put', { body: withCheckIn({ mode: 'always', selfCheckIn: 'yes' }) }).expect(400)
        expect(wrong.body).toEqual(
          invalid([
            'checkIn.mode must be one of the following values: when_needed, off, everyone',
            'checkIn.selfCheckIn must be a boolean value',
          ]),
        )
        expect(await auditEntries()).toEqual([])
      })

      it('the mode off with self check-in off saves, and the kiosks stay paired and listed', async () => {
        await call('put', { body: withCheckIn({ mode: 'when_needed', selfCheckIn: true }) }).expect(200)
        const staff = await onJih((tx) =>
          tx.staffMember.findFirstOrThrow({
            where: { centreId: JIH, userAccountId: adminAccountId },
            select: { id: true },
          }),
        )
        const kiosk = await onJih((tx) =>
          tx.checkInKiosk.create({
            data: { centreId: JIH, tokenHash: 'a'.repeat(64), createdByStaffId: staff.id },
          }),
        )
        try {
          const res = await call('put', { body: withCheckIn({ mode: 'off', selfCheckIn: false }) }).expect(200)
          expect(res.body.checkIn).toEqual({
            mode: 'off',
            selfCheckIn: false,
            kiosks: [
              {
                id: kiosk.id,
                createdAt: kiosk.createdAt.toISOString(),
                createdByName: expect.any(String),
                lastUsedAt: null,
              },
            ],
            offBlockedByBenefit: false,
          })
        } finally {
          await onJih((tx) => tx.checkInKiosk.delete({ where: { id: kiosk.id } }))
        }
      })

      describe('against benefit cards (benefit-cards design §2.6)', () => {
        const OFF = { mode: 'off', selfCheckIn: false }
        const NEEDS_CHECK_IN = {
          statusCode: 409,
          code: 'BENEFIT_NEEDS_CHECK_IN',
          message:
            'Check-in cannot be turned off while a benefit card provider is enabled or a booking has unconfirmed cards.',
        }

        const multiSport = () =>
          onJih((tx) => tx.benefitProvider.findFirstOrThrow({ where: { centreId: JIH, name: 'MultiSport' } }))

        const enableMultiSport = async () => {
          const { id } = await multiSport()
          await onJih((tx) => tx.benefitProvider.update({ where: { id }, data: { enabled: true } }))
        }

        let hour = 0

        /** A use of a new Squash booking in the given status, under the (disabled) MultiSport row. */
        const useOn = async (status: BookingStatus, confirmed = false) => {
          const provider = await multiSport()
          hour += 1
          await onJih(async (tx) => {
            const order = await tx.order.create({
              data: { centreId: JIH, customerProfileId: PEOPLE_IDS.jihCustomer, currency: 'CZK' },
            })
            const booking = await tx.booking.create({
              data: {
                centreId: JIH,
                resourceId: CATALOGUE_IDS.resources.squashKurt4,
                activityId: ACT.squash,
                orderId: order.id,
                bookerProfileId: PEOPLE_IDS.jihCustomer,
                cancellationPolicyId: basePolicyId,
                status,
                source: 'online',
                startsAt: new Date(Date.UTC(2027, 0, 5, hour)),
                endsAt: new Date(Date.UTC(2027, 0, 5, hour + 1)),
                qrToken: randomBytes(32).toString('base64url'),
              },
              select: { id: true },
            })
            await tx.benefitCardUse.create({
              data: {
                centreId: JIH,
                bookingId: booking.id,
                providerId: provider.id,
                cardsDeclared: 2,
                minutesPerCard: 30,
                ...(confirmed
                  ? { cardsUsed: 2, coveredMinutes: 60, coveredMinor: 30000, confirmedAt: new Date() }
                  : {}),
              },
            })
          })
        }

        const storedMode = async () =>
          (
            await onJih((tx) =>
              tx.centreSettings.findUniqueOrThrow({ where: { centreId: JIH }, select: { checkInMode: true } }),
            )
          ).checkInMode

        const expectRefused = async () => {
          const read = await call('get').expect(200)
          expect(read.body.checkIn.offBlockedByBenefit).toBe(true)
          const res = await call('put', { body: withCheckIn(OFF) }).expect(409)
          expect(res.body).toEqual(NEEDS_CHECK_IN)
          expect(await storedMode()).toBe('when_needed')
          expect(await auditEntries()).toEqual([])
        }

        const expectAllowed = async () => {
          const read = await call('get').expect(200)
          expect(read.body.checkIn.offBlockedByBenefit).toBe(false)
          const res = await call('put', { body: withCheckIn(OFF) }).expect(200)
          expect(res.body.checkIn).toEqual({ ...OFF, kiosks: [], offBlockedByBenefit: false })
          expect(await storedMode()).toBe('off')
        }

        it('409 while a provider is enabled; nothing is written', async () => {
          await enableMultiSport()
          await expectRefused()
        })

        it('409 with a pending use on a disabled provider, on an unpaid and on a paid booking', async () => {
          await useOn(BookingStatus.confirmed_unpaid)
          await expectRefused()
          await onJih((tx) => tx.benefitCardUse.deleteMany({ where: { centreId: JIH } }))
          await useOn(BookingStatus.confirmed_paid)
          await expectRefused()
        })

        it('off saves with every provider disabled and no pending use', async () => {
          await expectAllowed()
        })

        it('off saves past a confirmed use and past a pending use of a booking no longer confirmed', async () => {
          await useOn(BookingStatus.checked_in, true)
          await onJih((tx) => tx.booking.updateMany({ where: { centreId: JIH }, data: { status: 'completed' } }))
          await useOn(BookingStatus.no_show)
          await expectAllowed()
        })

        it('a save that keeps the mode away from off is not refused, and the rules form saves as before', async () => {
          await enableMultiSport()
          const everyone = await call('put', { body: withCheckIn({ mode: 'everyone', selfCheckIn: false }) }).expect(
            200,
          )
          expect(everyone.body.checkIn).toEqual({
            mode: 'everyone',
            selfCheckIn: false,
            kiosks: [],
            offBlockedByBenefit: true,
          })
          await call('put', { body: DEFAULT_BODY }).expect(200)
        })

        it('checks under the configuration lock, taken before the read', async () => {
          await enableMultiSport()
          const order: string[] = []
          const lock = jest.spyOn(ConfigScope.prototype, 'lock').mockImplementation(() => {
            order.push('lock')
            return Promise.resolve()
          })
          const read = jest.spyOn(
            BookingRulesService.prototype as unknown as { offBlockedByBenefit(): Promise<boolean> },
            'offBlockedByBenefit',
          )
          read.mockImplementation(() => {
            order.push('read')
            return Promise.resolve(true)
          })
          try {
            await call('put', { body: withCheckIn(OFF) }).expect(409)
            expect(order).toEqual(['lock', 'read'])
          } finally {
            lock.mockRestore()
            read.mockRestore()
          }
        })

        it('reception reads the flag', async () => {
          await enableMultiSport()
          const read = await call('get', { identity: 'test-reception' }).expect(200)
          expect(read.body.checkIn.offBlockedByBenefit).toBe(true)
        })
      })

      it('reception reads the settings, and may not save them', async () => {
        const read = await call('get', { identity: 'test-reception' }).expect(200)
        expect(read.body.checkIn).toEqual(DEFAULT_CHECK_IN)
        expect(read.headers['cache-control']).toBe('no-store')
        const res = await call('put', {
          body: withCheckIn({ mode: 'everyone', selfCheckIn: true }),
          identity: 'test-reception',
        }).expect(403)
        expect(res.body.code).toBe('FORBIDDEN')
        const stored = await onJih((tx) =>
          tx.centreSettings.findUniqueOrThrow({ where: { centreId: JIH }, select: { checkInMode: true } }),
        )
        expect(stored.checkInMode).toBe('when_needed')
      })
    })

    describe('reminder lead (notifications design §2.6, §4)', () => {
      const withLead = (reminderLeadHours: unknown) => ({ ...DEFAULT_BODY, reminderLeadHours })
      const storedLead = async () =>
        (await onJih((tx) => tx.centreSettings.findUniqueOrThrow({ where: { centreId: JIH } }))).reminderLeadHours

      it.each([0, 168])('accepts %i, answers it, stores it and audits the change', async (lead) => {
        const res = await call('put', { body: withLead(lead) }).expect(200)
        expect(res.body.reminderLeadHours).toBe(lead)
        expect(await storedLead()).toBe(lead)
        expect((await call('get', { identity: 'test-reception' }).expect(200)).body.reminderLeadHours).toBe(lead)
        const settings = await onJih((tx) => tx.centreSettings.findUniqueOrThrow({ where: { centreId: JIH } }))
        expect(await auditEntries()).toEqual([
          {
            actorAccountId: adminAccountId,
            entityType: 'CentreSettings',
            entityId: settings.id,
            oldValues: { reminderLeadHours: 24 },
            newValues: { reminderLeadHours: lead },
          },
        ])
      })

      it('keeps the lead when the form leaves it out, and audits nothing for the same value', async () => {
        await call('put', { body: withLead(48) }).expect(200)
        await onJih((tx) => tx.auditLogEntry.deleteMany({ where: { centreId: JIH } }))
        const res = await call('put', { body: { ...DEFAULT_BODY, holdMinutes: 20 } }).expect(200)
        expect(res.body.reminderLeadHours).toBe(48)
        expect((await auditEntries()).map((entry) => entry.newValues)).toEqual([{ holdMinutes: 20 }])
        await onJih((tx) => tx.auditLogEntry.deleteMany({ where: { centreId: JIH } }))
        await call('put', { body: withLead(48) }).expect(200)
        const again = await call('put', { body: { ...withLead(48), holdMinutes: 20 } }).expect(200)
        expect(again.body.reminderLeadHours).toBe(48)
        expect((await auditEntries()).map((entry) => entry.newValues)).toEqual([
          { holdMinutes: 15 },
          { holdMinutes: 20 },
        ])
      })

      it.each([
        [-1, ['reminderLeadHours must not be less than 0']],
        [169, ['reminderLeadHours must not be greater than 168']],
        [1.5, ['reminderLeadHours must be an integer number']],
        [
          '24',
          [
            'reminderLeadHours must not be greater than 168',
            'reminderLeadHours must not be less than 0',
            'reminderLeadHours must be an integer number',
          ],
        ],
      ])('400 on %p, and nothing is written', async (lead, messages) => {
        const res = await call('put', { body: withLead(lead) }).expect(400)
        expect(res.body).toEqual(invalid(messages))
        expect(await storedLead()).toBe(24)
      })

      it('400 on what the outbox owns: the whitelist holds', async () => {
        const body = { ...DEFAULT_BODY, status: 'sent', attempts: 1, outcome: 'stale', sentAt: '2026-11-10T09:00:00Z' }
        const res = await call('put', { body }).expect(400)
        expect(res.body).toEqual(
          invalid([
            'property status should not exist',
            'property attempts should not exist',
            'property outcome should not exist',
            'property sentAt should not exist',
          ]),
        )
      })

      it('reception reads the lead and may not save it; another centre keeps its own', async () => {
        const reception = await call('put', { body: withLead(48), identity: 'test-reception' }).expect(403)
        expect(reception.body.code).toBe('FORBIDDEN')
        expect(await storedLead()).toBe(24)
        await call('put', { body: withLead(48) }).expect(200)
        const sever = await inCentre(db, CENTRE_IDS.sever, (tx) =>
          tx.centreSettings.findUniqueOrThrow({ where: { centreId: CENTRE_IDS.sever } }),
        )
        expect(sever.reminderLeadHours).toBe(24)
      })
    })

    it('is the centre admin’s: reception 403 FORBIDDEN, then the admin succeeds with the same body', async () => {
      await expectStaffProtected(app, 'put', centreUrl('jih', RULES), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      const reception = await call('put', { body: JIH_BODY, identity: 'test-reception' }).expect(403)
      expect(reception.body.code).toBe('FORBIDDEN')
      await call('put', { body: JIH_BODY }).expect(200)
      const foreign = await call('put', { body: JIH_BODY, identity: 'test-sever-admin' }).expect(404)
      expect(foreign.body.code).toBe('NOT_FOUND')
    })
  })
})
