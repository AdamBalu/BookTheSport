import { GroupJoinRule, GroupMembershipSource } from '../../generated/prisma'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS, seedPricing } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { ARCHIVE_PATH, CUSTOMER_GROUPS_PATH, IMPACT_PATH, PRICING_PATH, RESTORE_PATH } from '../../src/pricing/config'
import { catalogueSpec, invalid, RECORD_NOT_FOUND, UNKNOWN_ID } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { defaultGroupIdOf } from '../utils/pricing.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'

const JIH = CENTRE_IDS.jih
const G = PRICING_IDS.groups
const SEEDED_GROUPS = Object.values(G)
/** Friday 30 October 2026, 10:00 in Prague: the seeded memberships of Studenti (from 1 September) are valid today. */
const NOW = '2026-10-30T09:00:00Z'
/** The seeded walk-in Petr Novák (identities seed): a jih profile in no seeded group. */
const WALK_IN = 'c2000000-0000-4000-8000-000000000201'
const TODAY = '2026-10-30'

const GROUPS = `/${PRICING_PATH}/${CUSTOMER_GROUPS_PATH}`
const group = (id: string) => `${GROUPS}/${id}`
const impactOf = (id: string, query: string) => `${group(id)}/${IMPACT_PATH}?${query}`
const archiveOf = (id: string) => `${group(id)}/${ARCHIVE_PATH}`
const restoreOf = (id: string) => `${group(id)}/${RESTORE_PATH}`
const jih = (path: string) => centreUrl('jih', path)

const error = (statusCode: number, code: string, message: string) => ({ statusCode, code, message })
const NAME_TAKEN = error(409, 'GROUP_NAME_TAKEN', 'Another customer group of this centre already has this name.')
const DEFAULT_LOCKED = error(409, 'DEFAULT_GROUP_LOCKED', 'The default customer group cannot be changed or archived.')
const GROUP_ARCHIVED = error(409, 'CUSTOMER_GROUP_ARCHIVED', 'The customer group is archived.')
const LIMIT_REACHED = error(
  409,
  'PRICING_LIMIT_REACHED',
  'The centre already has the maximum number of customer groups.',
)
const validity = (message: string, statusCode = 400) => error(statusCode, 'INVALID_GROUP_VALIDITY', message)
const NOT_EXACT = validity('The validity rule must state exactly the parameter of its kind.')
const DOCUMENT_NOT_DESK = validity('Only a group verified at the desk can follow the document’s expiry.')
const DATE_PAST = validity('The validity end date must be today or later.')
const MMDD_INVALID = validity('The yearly validity end must be a day of the year (MMDD).')
const MONTHS_INVALID = validity('The validity must last between 1 and 60 months.')
const NOT_RECOMPUTABLE = validity('The document’s expiry cannot be recomputed for existing members.', 409)
const OVERLAP = error(
  409,
  'GROUP_MEMBERSHIP_OVERLAP',
  'A recomputed membership would overlap another membership of the same customer in this group.',
)

const PERMANENT = { kind: 'permanent', untilDate: null, untilMmdd: null, months: null }
const DOCUMENT = { kind: 'document', untilDate: null, untilMmdd: null, months: null }
const untilDate = (date: string) => ({ ...PERMANENT, kind: 'until_date', untilDate: date })
const yearly = (mmdd: number) => ({ ...PERMANENT, kind: 'yearly', untilMmdd: mmdd })
const months = (n: number) => ({ ...PERMANENT, kind: 'months', months: n })

/** A group as the api answers it. */
const answer = (
  id: string,
  name: string,
  sortOrder: number,
  joinRule: string,
  rule: object,
  memberCount: number,
  archivedAt: string | null = null,
) => ({ id, name, isDefault: joinRule === 'automatic', joinRule, validity: rule, memberCount, sortOrder, archivedAt })

const STUDENTI = answer(G.studenti, 'Studenti', 1, 'desk_verified', DOCUMENT, 2)
const CLENOVE = answer(G.clenove, 'Členové', 2, 'manual', PERMANENT, 1)
const VS_LIGA = answer(G.vsLiga, 'VŠ liga', 3, 'manual', untilDate('2027-06-30'), 0)
const SENIORI = answer(G.seniori, 'Senioři 65+', 4, 'desk_verified', PERMANENT, 0)

/** The audit entry pairs each new key with its old value: before a recompute there was none. */
const NOT_RECOMPUTED = { appliedToExisting: null, recomputedMembers: null }

const page = (data: object[], total = data.length) => ({ data, pageSize: 100, pageNumber: 0, pageCount: 1, total })

/** The audited columns of a group as an entry stores them. */
const audited = (name: string, sortOrder: number, joinRule: string, rule: Record<string, unknown>) => ({
  name,
  sortOrder,
  joinRule,
  validityKind: rule.kind,
  validUntilDate: rule.untilDate,
  validUntilMmdd: rule.untilMmdd,
  validityMonths: rule.months,
})

describe('CustomerGroupsController', () => {
  const { ctx, call, auditEntries } = catalogueSpec()
  let defaultId: string
  let severDefaultId: string
  let profileCount: number

  const inJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(ctx.db, JIH, fn)
  const defaultAnswer = () => answer(defaultId, 'Všichni', 0, 'automatic', PERMANENT, profileCount)
  const actor = () => ctx.adminAccountId

  beforeAll(() => {
    freezeDate(NOW)
  })

  /** Back to the seeded groups and memberships, after catalogueSpec has re-seeded the catalogue and emptied the audit log. */
  beforeEach(async () => {
    await inJih(async (tx) => {
      await tx.customerGroupMembership.deleteMany()
      await tx.customerGroup.deleteMany({
        where: { id: { notIn: SEEDED_GROUPS }, joinRule: { not: GroupJoinRule.automatic } },
      })
      // A recreated default group may carry the fallback name.
      await tx.customerGroup.updateMany({
        where: { centreId: JIH, joinRule: GroupJoinRule.automatic },
        data: { name: 'Všichni' },
      })
    })
    await seedPricing(ctx.db)
    defaultId = await defaultGroupIdOf(ctx.db, JIH)
    severDefaultId = await defaultGroupIdOf(ctx.db, CENTRE_IDS.sever)
    profileCount = await inJih((tx) => tx.customerProfile.count({ where: { centreId: JIH, deletedAt: null } }))
  })

  afterAll(() => {
    jest.useRealTimers()
  })

  const membership = (
    groupId: string,
    customerProfileId: string,
    validFrom: string,
    validUntil: string | null,
    extra: { source?: GroupMembershipSource; revokedAt?: Date } = {},
  ) =>
    inJih((tx) =>
      tx.customerGroupMembership.create({
        data: {
          centreId: JIH,
          groupId,
          customerProfileId,
          source: extra.source ?? GroupMembershipSource.manual,
          validFrom: new Date(validFrom),
          validUntil: validUntil === null ? null : new Date(validUntil),
          revokedAt: extra.revokedAt ?? null,
        },
      }),
    )

  const membershipsOf = (groupId: string) =>
    inJih((tx) =>
      tx.customerGroupMembership.findMany({
        where: { groupId },
        orderBy: { id: 'asc' },
        select: { customerProfileId: true, source: true, validUntil: true, updatedBy: true },
      }),
    )

  /** Fills jih up to 20 non-archived groups (the default and the seeded ones included). */
  const fillGroups = () =>
    inJih(async (tx) =>
      tx.customerGroup.createMany({
        data: Array.from(
          { length: 20 - (await tx.customerGroup.count({ where: { centreId: JIH, archivedAt: null } })) },
          (_, i) => ({
            centreId: JIH,
            name: `Skupina ${String(i)}`,
            sortOrder: 10 + i,
            joinRule: GroupJoinRule.manual,
            validityKind: 'permanent' as const,
          }),
        ),
      }),
    )

  const create = (body: object) => call('post', GROUPS, { body })
  const manualGroup = (name: string, rule: object = PERMANENT) => ({ name, joinRule: 'manual', validity: rule })

  describe('[GET] /pricing/customer-groups', () => {
    it('is reception-readable, and another centre’s staff get the unknown-route 404', async () => {
      await expectStaffProtected(ctx.app, 'get', jih(GROUPS), { minRole: StaffRoleEnum.RECEPTION })
      const foreign = await call('get', GROUPS, { identity: 'test-sever-admin' }).expect(404)
      expect(foreign.body).toEqual({ statusCode: 404, code: 'NOT_FOUND', message: expect.any(String) })
    })

    it('lists the default group first, then the seeded groups with the members valid today (PRC-3)', async () => {
      const res = await call('get', GROUPS, { identity: 'test-reception' }).expect(200)
      expect(res.body).toEqual(page([defaultAnswer(), STUDENTI, CLENOVE, VS_LIGA, SENIORI]))
    })

    it('counts a membership only on the days it is valid and while it is not revoked (pricing design §2.2)', async () => {
      await membership(G.seniori, PEOPLE_IDS.jihCustomer, '2026-10-30', '2026-10-30')
      await membership(G.seniori, PEOPLE_IDS.evaSvobodova, '2026-01-01', '2026-10-29')
      await membership(G.vsLiga, PEOPLE_IDS.jihCustomer, '2026-10-31', null)
      await membership(G.vsLiga, PEOPLE_IDS.evaSvobodova, '2026-01-01', null, { revokedAt: new Date(NOW) })
      const res = await call('get', GROUPS, { identity: 'test-reception' }).expect(200)
      expect(res.body).toEqual(page([defaultAnswer(), STUDENTI, CLENOVE, VS_LIGA, { ...SENIORI, memberCount: 1 }]))
    })

    it('hides archived groups unless includeArchived=true, and pages', async () => {
      const archived = await call('post', archiveOf(G.vsLiga)).expect(200)
      const active = await call('get', GROUPS, { identity: 'test-reception' }).expect(200)
      expect(active.body).toEqual(page([defaultAnswer(), STUDENTI, CLENOVE, SENIORI]))

      const all = await call('get', `${GROUPS}?includeArchived=true`, { identity: 'test-reception' }).expect(200)
      expect(all.body).toEqual(
        page([defaultAnswer(), STUDENTI, CLENOVE, { ...VS_LIGA, archivedAt: archived.body.archivedAt }, SENIORI]),
      )
      const second = await call('get', `${GROUPS}?pageSize=2&pageNumber=1`, { identity: 'test-reception' }).expect(200)
      expect(second.body).toEqual({ data: [CLENOVE, SENIORI], pageSize: 2, pageNumber: 1, pageCount: 2, total: 4 })
    })

    it('creates a missing default group under the lock, without an audit entry (deploy-window safety net)', async () => {
      await inJih(async (tx) => {
        await tx.priceCell.deleteMany({ where: { groupId: defaultId } })
        await tx.customerGroup.delete({ where: { id: defaultId } })
      })
      const res = await call('get', GROUPS, { identity: 'test-reception' }).expect(200)
      const created = await defaultGroupIdOf(ctx.db, JIH)
      expect(res.body).toEqual(
        page([
          answer(created, 'Všichni', 0, 'automatic', PERMANENT, profileCount),
          STUDENTI,
          CLENOVE,
          VS_LIGA,
          SENIORI,
        ]),
      )
      expect(await auditEntries()).toEqual([])
    })

    it('names the recreated default group around a non-archived group holding its name', async () => {
      await inJih(async (tx) => {
        await tx.priceCell.deleteMany({ where: { groupId: defaultId } })
        await tx.customerGroup.delete({ where: { id: defaultId } })
        await tx.customerGroup.create({
          data: {
            id: UNKNOWN_ID,
            centreId: JIH,
            name: 'všichni',
            sortOrder: 9,
            joinRule: 'manual',
            validityKind: 'permanent',
          },
        })
      })
      const res = await call('get', GROUPS, { identity: 'test-reception' }).expect(200)
      const created = await defaultGroupIdOf(ctx.db, JIH)
      expect(res.body).toEqual(
        page([
          answer(created, 'Všichni (výchozí)', 0, 'automatic', PERMANENT, profileCount),
          STUDENTI,
          CLENOVE,
          VS_LIGA,
          SENIORI,
          answer(UNKNOWN_ID, 'všichni', 9, 'manual', PERMANENT, 0),
        ]),
      )
    })

    it.each([
      ['a create', () => create(manualGroup('Junioři')).expect(201)],
      ['a restore', () => call('post', restoreOf(G.vsLiga)).expect(200)],
    ])('recreates a missing default group before %s, at sort order 0', async (_label, write) => {
      await inJih(async (tx) => {
        await tx.priceCell.deleteMany({ where: { groupId: defaultId } })
        await tx.customerGroup.delete({ where: { id: defaultId } })
        await tx.customerGroup.update({ where: { id: G.vsLiga }, data: { archivedAt: new Date(NOW) } })
      })
      await write()
      const created = await inJih((tx) =>
        tx.customerGroup.findFirstOrThrow({
          where: { centreId: JIH, joinRule: GroupJoinRule.automatic },
          select: { name: true, sortOrder: true },
        }),
      )
      expect(created).toEqual({ name: 'Všichni', sortOrder: 0 })
    })

    it('rejects unknown query parameters (whitelist)', async () => {
      const res = await call('get', `${GROUPS}?joinRule=manual`).expect(400)
      expect(res.body).toEqual(invalid(['property joinRule should not exist']))
    })
  })

  describe('[GET] /pricing/customer-groups/:groupId', () => {
    it('is reception-readable; another centre’s group or an unknown id is 404 (XC-3)', async () => {
      await expectStaffProtected(ctx.app, 'get', jih(group(G.studenti)), { minRole: StaffRoleEnum.RECEPTION })
      const res = await call('get', group(G.studenti), { identity: 'test-reception' }).expect(200)
      expect(res.body).toEqual(STUDENTI)
      const all = await call('get', group(defaultId), { identity: 'test-reception' }).expect(200)
      expect(all.body).toEqual(defaultAnswer())
      await expectForeignCentre404(ctx.app, 'get', jih(group(severDefaultId)))
      expect((await call('get', group(UNKNOWN_ID)).expect(404)).body).toEqual(RECORD_NOT_FOUND)
    })
  })

  describe('[POST] /pricing/customer-groups', () => {
    it('is centre-admin only', async () => {
      await expectStaffProtected(ctx.app, 'post', jih(GROUPS), { minRole: StaffRoleEnum.CENTRE_ADMIN })
    })

    it('creates a group appended last, with one audit entry', async () => {
      const res = await create({ name: '  Junioři ', joinRule: 'manual', validity: months(12) }).expect(201)
      expect(res.body).toEqual(answer(expect.any(String), 'Junioři', 5, 'manual', months(12), 0))
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: actor(),
          entityType: 'CustomerGroup',
          entityId: res.body.id,
          oldValues: null,
          newValues: audited('Junioři', 5, 'manual', months(12)),
        },
      ])
      const list = await call('get', GROUPS).expect(200)
      expect(list.body.total).toBe(6)
    })

    it.each([
      ['permanent', 'manual', PERMANENT],
      ['until_date, today included', 'manual', untilDate(TODAY)],
      ['yearly, 29 February', 'manual', yearly(229)],
      ['yearly', 'desk_verified', yearly(630)],
      ['months, 60', 'manual', months(60)],
      ['document', 'desk_verified', DOCUMENT],
    ])('accepts each validity kind: %s (%s)', async (_label, joinRule, rule) => {
      const res = await create({ name: 'Nová', joinRule, validity: rule }).expect(201)
      expect(res.body).toEqual(answer(expect.any(String), 'Nová', 5, joinRule, rule, 0))
    })

    it.each([
      ['a parameter of another kind', manualGroup('X', { ...PERMANENT, months: 12 }), NOT_EXACT],
      ['until_date without its date', manualGroup('X', { ...untilDate(TODAY), untilDate: null }), NOT_EXACT],
      ['yearly with a second parameter', manualGroup('X', { ...yearly(630), untilDate: '2027-01-01' }), NOT_EXACT],
      ['document for a manual group', manualGroup('X', DOCUMENT), DOCUMENT_NOT_DESK],
      ['an end date in the past', manualGroup('X', untilDate('2026-10-29')), DATE_PAST],
      ['30 February', manualGroup('X', yearly(230)), MMDD_INVALID],
      ['month 13', manualGroup('X', yearly(1301)), MMDD_INVALID],
      ['day 0', manualGroup('X', yearly(600)), MMDD_INVALID],
      ['0 months', manualGroup('X', months(0)), MONTHS_INVALID],
      ['61 months', manualGroup('X', months(61)), MONTHS_INVALID],
    ])('400 INVALID_GROUP_VALIDITY: %s', async (_label, body, expected) => {
      expect((await create(body).expect(400)).body).toEqual(expected)
      expect(await auditEntries()).toEqual([])
    })

    it('400 on an empty body, a join rule that cannot be created and undeclared fields (whitelist)', async () => {
      expect((await create({}).expect(400)).body).toEqual(
        invalid([
          'name must be a string',
          'name must be longer than or equal to 1 characters',
          `joinRule must be one of the following values: manual, desk_verified, membership`,
          'validity must be an object',
        ]),
      )
      const automatic = await create({ ...manualGroup('X'), joinRule: 'automatic' }).expect(400)
      expect(automatic.body).toEqual(
        invalid(['joinRule must be one of the following values: manual, desk_verified, membership']),
      )
      const extra = { id: UNKNOWN_ID, centreId: JIH, isDefault: true, archivedAt: null, sortOrder: 0, memberCount: 9 }
      const foreign = await create({ ...manualGroup('X'), ...extra }).expect(400)
      expect(foreign.body).toEqual(invalid(Object.keys(extra).map((field) => `property ${field} should not exist`)))
      const nested = await create(manualGroup('X', { ...PERMANENT, validFrom: TODAY })).expect(400)
      expect(nested.body).toEqual(invalid(['validity.property validFrom should not exist']))
    })

    it('400 on a too long name, control characters, a bad date and missing nullable parameters', async () => {
      const long = await create(manualGroup('x'.repeat(41))).expect(400)
      expect(long.body).toEqual(invalid(['name must be shorter than or equal to 40 characters']))
      const control = await create(manualGroup('Bad\u0000name')).expect(400)
      expect(control.body).toEqual(invalid(['name must not contain control characters.']))
      const date = await create(manualGroup('X', untilDate('2027-02-30'))).expect(400)
      expect(date.body).toEqual(invalid(['validity.untilDate must be a calendar date YYYY-MM-DD.']))
      const missing = await create(manualGroup('X', { kind: 'permanent' })).expect(400)
      expect(missing.body).toEqual(
        invalid([
          'validity.untilDate must be a calendar date YYYY-MM-DD.',
          'validity.untilMmdd must be an integer number',
          'validity.months must be an integer number',
        ]),
      )
    })

    it('409 GROUP_NAME_TAKEN for a non-archived group’s name in any case; an archived one frees it', async () => {
      expect((await create(manualGroup('studenti')).expect(409)).body).toEqual(NAME_TAKEN)
      expect((await create(manualGroup('všichni')).expect(409)).body).toEqual(NAME_TAKEN)
      await call('post', archiveOf(G.clenove)).expect(200)
      await create(manualGroup('Členové')).expect(201)
    })

    it('409 PRICING_LIMIT_REACHED at 20 non-archived groups; archiving one makes room', async () => {
      await fillGroups()
      expect((await create(manualGroup('Navíc')).expect(409)).body).toEqual(LIMIT_REACHED)
      await call('post', archiveOf(G.seniori)).expect(200)
      await create(manualGroup('Navíc')).expect(201)
    })
  })

  describe('[PATCH] /pricing/customer-groups/:groupId', () => {
    it('is centre-admin only; another centre’s group is 404 (XC-3)', async () => {
      await expectStaffProtected(ctx.app, 'patch', jih(group(G.clenove)), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectForeignCentre404(ctx.app, 'patch', jih(group(severDefaultId)), { name: 'X' })
      expect((await call('patch', group(UNKNOWN_ID), { body: { name: 'X' } }).expect(404)).body).toEqual(
        RECORD_NOT_FOUND,
      )
    })

    it('renames with one audit entry of the changed field; the same values again are a no-op', async () => {
      const res = await call('patch', group(G.clenove), { body: { name: 'Členové klubu' } }).expect(200)
      expect(res.body).toEqual({ ...CLENOVE, name: 'Členové klubu' })
      await call('patch', group(G.clenove), { body: { name: 'Členové klubu', validity: PERMANENT } }).expect(200)
      await call('patch', group(G.clenove), { body: {} }).expect(200)
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: actor(),
          entityType: 'CustomerGroup',
          entityId: G.clenove,
          oldValues: { name: 'Členové' },
          newValues: { name: 'Členové klubu' },
        },
      ])
    })

    it('changes the rule for new members only: existing memberships keep their validity', async () => {
      const res = await call('patch', group(G.vsLiga), { body: { validity: yearly(630) } }).expect(200)
      expect(res.body).toEqual({ ...VS_LIGA, validity: yearly(630) })
      const before = await membershipsOf(G.studenti)
      await call('patch', group(G.studenti), { body: { validity: months(12) } }).expect(200)
      expect(await membershipsOf(G.studenti)).toEqual(before)
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: actor(),
          entityType: 'CustomerGroup',
          entityId: G.vsLiga,
          oldValues: { validityKind: 'until_date', validUntilDate: '2027-06-30', validUntilMmdd: null },
          newValues: { validityKind: 'yearly', validUntilDate: null, validUntilMmdd: 630 },
        },
        {
          actorAccountId: actor(),
          entityType: 'CustomerGroup',
          entityId: G.studenti,
          oldValues: { validityKind: 'document', validityMonths: null },
          newValues: { validityKind: 'months', validityMonths: 12 },
        },
      ])
    })

    it('recomputes the members valid today with applyToExisting; pass-granted and revoked ones stay (XC-26)', async () => {
      await membership(G.studenti, PEOPLE_IDS.jihCustomer, '2025-09-01', '2026-06-30')
      await membership(G.seniori, PEOPLE_IDS.jihCustomer, '2026-09-01', '2026-12-31', {
        source: GroupMembershipSource.membership,
      })
      await membership(G.seniori, PEOPLE_IDS.evaSvobodova, '2026-09-01', null, { revokedAt: new Date(NOW) })
      await membership(G.seniori, PEOPLE_IDS.evaSvobodova, '2026-10-01', null)
      // The seeded Studenti memberships: test-customer until 2027-06-30, Eva until 2026-12-31 (both from 2026-09-01).
      const res = await call('patch', group(G.studenti), {
        body: { validity: yearly(630), applyToExisting: true },
      }).expect(200)
      expect(res.body).toEqual({ ...STUDENTI, validity: yearly(630) })
      expect(await membershipsOf(G.studenti)).toEqual([
        {
          customerProfileId: PEOPLE_IDS.jihCustomer,
          source: 'desk_verified',
          validUntil: new Date('2027-06-30'),
          updatedBy: null,
        },
        {
          customerProfileId: PEOPLE_IDS.evaSvobodova,
          source: 'desk_verified',
          validUntil: new Date('2027-06-30'),
          updatedBy: actor(),
        },
        {
          customerProfileId: PEOPLE_IDS.jihCustomer,
          source: 'manual',
          validUntil: new Date('2026-06-30'),
          updatedBy: null,
        },
      ])

      await call('patch', group(G.seniori), { body: { validity: months(1), applyToExisting: true } }).expect(200)
      expect(await membershipsOf(G.seniori)).toEqual([
        {
          customerProfileId: PEOPLE_IDS.jihCustomer,
          source: 'membership',
          validUntil: new Date('2026-12-31'),
          updatedBy: null,
        },
        { customerProfileId: PEOPLE_IDS.evaSvobodova, source: 'manual', validUntil: null, updatedBy: null },
        {
          customerProfileId: PEOPLE_IDS.evaSvobodova,
          source: 'manual',
          validUntil: new Date('2026-10-31'),
          updatedBy: actor(),
        },
      ])
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: actor(),
          entityType: 'CustomerGroup',
          entityId: G.studenti,
          oldValues: { validityKind: 'document', validUntilMmdd: null, ...NOT_RECOMPUTED },
          newValues: { validityKind: 'yearly', validUntilMmdd: 630, appliedToExisting: true, recomputedMembers: 1 },
        },
        {
          actorAccountId: actor(),
          entityType: 'CustomerGroup',
          entityId: G.seniori,
          oldValues: { validityKind: 'permanent', validityMonths: null, ...NOT_RECOMPUTED },
          newValues: { validityKind: 'months', validityMonths: 1, appliedToExisting: true, recomputedMembers: 1 },
        },
      ])
    })

    it('audits a recompute of an unchanged rule, and nothing when the recompute changes nothing', async () => {
      await membership(G.vsLiga, PEOPLE_IDS.evaSvobodova, '2026-10-01', '2026-11-30')
      await call('patch', group(G.vsLiga), {
        body: { validity: untilDate('2027-06-30'), applyToExisting: true },
      }).expect(200)
      await call('patch', group(G.vsLiga), {
        body: { validity: untilDate('2027-06-30'), applyToExisting: true },
      }).expect(200)
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: actor(),
          entityType: 'CustomerGroup',
          entityId: G.vsLiga,
          oldValues: NOT_RECOMPUTED,
          newValues: { appliedToExisting: true, recomputedMembers: 1 },
        },
      ])
    })

    it('409 GROUP_MEMBERSHIP_OVERLAP when a recomputed end reaches a later membership of the same customer', async () => {
      await membership(G.vsLiga, PEOPLE_IDS.evaSvobodova, '2026-10-01', '2026-11-30')
      await membership(G.vsLiga, PEOPLE_IDS.evaSvobodova, '2026-12-01', '2027-01-31')
      const impact = await call('get', impactOf(G.vsLiga, 'kind=until_date&untilDate=2027-06-30')).expect(200)
      expect(impact.body).toEqual({
        memberCount: 1,
        endEarlierCount: 0,
        endedCount: 0,
        conflictCount: 1,
        uniformValidUntil: '2027-06-30',
        recomputable: true,
      })
      const res = await call('patch', group(G.vsLiga), {
        body: { validity: untilDate('2027-06-30'), applyToExisting: true },
      }).expect(409)
      expect(res.body).toEqual(OVERLAP)
      expect(await auditEntries()).toEqual([])
    })

    it('renames a group whose unchanged until_date rule has passed; a recompute with it is still refused', async () => {
      await inJih((tx) =>
        tx.customerGroup.update({ where: { id: G.vsLiga }, data: { validUntilDate: new Date('2026-10-01') } }),
      )
      const expired = untilDate('2026-10-01')
      const renamed = await call('patch', group(G.vsLiga), { body: { name: 'VŠ liga 2026' } }).expect(200)
      expect(renamed.body).toEqual({ ...VS_LIGA, name: 'VŠ liga 2026', validity: expired })
      await call('patch', group(G.vsLiga), { body: { name: 'VŠ liga 2025/26', validity: expired } }).expect(200)
      const recompute = await call('patch', group(G.vsLiga), {
        body: { validity: expired, applyToExisting: true },
      }).expect(400)
      expect(recompute.body).toEqual(DATE_PAST)
      expect(
        (await call('patch', group(G.vsLiga), { body: { validity: untilDate('2026-10-29') } }).expect(400)).body,
      ).toEqual(DATE_PAST)
    })

    it('400 with its own message for validity: null', async () => {
      const res = await call('patch', group(G.clenove), { body: { validity: null } }).expect(400)
      expect(res.body).toEqual(
        invalid([
          'validity must not be null.',
          'validity must be an object',
          'nested property validity must be either object or array',
        ]),
      )
    })

    it('409 INVALID_GROUP_VALIDITY for a recompute to the document’s expiry', async () => {
      const res = await call('patch', group(G.seniori), {
        body: { validity: DOCUMENT, applyToExisting: true },
      }).expect(409)
      expect(res.body).toEqual(NOT_RECOMPUTABLE)
      expect(await auditEntries()).toEqual([])
    })

    it('409 DEFAULT_GROUP_LOCKED for the default group, CUSTOMER_GROUP_ARCHIVED for an archived one', async () => {
      expect((await call('patch', group(defaultId), { body: { name: 'Lidé' } }).expect(409)).body).toEqual(
        DEFAULT_LOCKED,
      )
      await call('post', archiveOf(G.seniori)).expect(200)
      expect((await call('patch', group(G.seniori), { body: { name: 'Senioři' } }).expect(409)).body).toEqual(
        GROUP_ARCHIVED,
      )
    })

    it('409 GROUP_NAME_TAKEN; 400 for an invalid rule, applyToExisting without validity and undeclared fields', async () => {
      expect((await call('patch', group(G.clenove), { body: { name: 'STUDENTI' } }).expect(409)).body).toEqual(
        NAME_TAKEN,
      )
      expect((await call('patch', group(G.clenove), { body: { validity: DOCUMENT } }).expect(400)).body).toEqual(
        DOCUMENT_NOT_DESK,
      )
      const alone = await call('patch', group(G.clenove), { body: { applyToExisting: true } }).expect(400)
      expect(alone.body).toEqual(
        invalid(['validity must be given with applyToExisting.', 'validity must be an object']),
      )
      const extra = { joinRule: 'desk_verified', id: UNKNOWN_ID, centreId: JIH, isDefault: false, archivedAt: null }
      const foreign = await call('patch', group(G.clenove), { body: extra }).expect(400)
      expect(foreign.body).toEqual(invalid(Object.keys(extra).map((field) => `property ${field} should not exist`)))
      expect(await auditEntries()).toEqual([])
    })
  })

  describe('[GET] /pricing/customer-groups/:groupId/impact', () => {
    const impact = (id: string, query: string) => call('get', impactOf(id, query))

    it('is centre-admin only; another centre’s group is 404 (XC-3)', async () => {
      await expectStaffProtected(ctx.app, 'get', jih(impactOf(G.studenti, 'kind=permanent')), {
        minRole: StaffRoleEnum.CENTRE_ADMIN,
      })
      await expectForeignCentre404(ctx.app, 'get', jih(impactOf(severDefaultId, 'kind=permanent')))
    })

    it.each([
      [
        'yearly 630',
        'kind=yearly&untilMmdd=630',
        { endEarlierCount: 0, endedCount: 0, uniformValidUntil: '2027-06-30' },
      ],
      [
        'until_date 2026-12-01',
        'kind=until_date&untilDate=2026-12-01',
        { endEarlierCount: 2, endedCount: 0, uniformValidUntil: '2026-12-01' },
      ],
      ['months 1 (ended)', 'kind=months&months=1', { endEarlierCount: 2, endedCount: 2, uniformValidUntil: null }],
      ['permanent', 'kind=permanent', { endEarlierCount: 0, endedCount: 0, uniformValidUntil: null }],
    ])('counts the Studenti members a recompute to %s changes (seed)', async (_label, query, counts) => {
      const res = await impact(G.studenti, query).expect(200)
      expect(res.body).toEqual({ memberCount: 2, ...counts, conflictCount: 0, recomputable: true })
    })

    it('leaves out pass-granted, revoked and not-yet-valid memberships; a document rule is not recomputable', async () => {
      await membership(G.studenti, PEOPLE_IDS.jihCustomer, '2025-09-01', '2026-06-30')
      await membership(G.seniori, PEOPLE_IDS.jihCustomer, '2026-01-01', null, {
        source: GroupMembershipSource.membership,
      })
      await membership(G.seniori, PEOPLE_IDS.evaSvobodova, '2026-01-01', null, { revokedAt: new Date(NOW) })
      await membership(G.seniori, PEOPLE_IDS.evaSvobodova, '2026-11-01', null)
      const seniori = await impact(G.seniori, 'kind=yearly&untilMmdd=1231').expect(200)
      expect(seniori.body).toEqual({
        memberCount: 0,
        endEarlierCount: 0,
        endedCount: 0,
        conflictCount: 0,
        uniformValidUntil: null,
        recomputable: true,
      })
      const document = await impact(G.studenti, 'kind=document').expect(200)
      expect(document.body).toEqual({
        memberCount: 2,
        endEarlierCount: 0,
        endedCount: 0,
        conflictCount: 0,
        uniformValidUntil: null,
        recomputable: false,
      })
      expect(await auditEntries()).toEqual([])
    })

    it('gives no uniform yearly end when members started in different years', async () => {
      // Petr from 2025-10-01: the next 30 June is 2026-06-30, already past; the seeded two get 2027-06-30.
      await membership(G.studenti, WALK_IN, '2025-10-01', null)
      const res = await impact(G.studenti, 'kind=yearly&untilMmdd=630').expect(200)
      expect(res.body).toEqual({
        memberCount: 3,
        endEarlierCount: 1,
        endedCount: 1,
        conflictCount: 0,
        uniformValidUntil: null,
        recomputable: true,
      })
    })

    it('counts a membership revoked from a future instant as valid today, in the list and the impact', async () => {
      const tomorrow = new Date('2026-10-31T09:00:00Z')
      await membership(G.seniori, WALK_IN, '2026-10-01', null, { revokedAt: tomorrow })
      const res = await impact(G.seniori, 'kind=until_date&untilDate=2026-12-31').expect(200)
      expect(res.body).toEqual({
        memberCount: 1,
        endEarlierCount: 1,
        endedCount: 0,
        conflictCount: 0,
        uniformValidUntil: '2026-12-31',
        recomputable: true,
      })
      expect((await call('get', group(G.seniori)).expect(200)).body).toEqual({ ...SENIORI, memberCount: 1 })
    })

    it('400 for an invalid rule or query; 409 for the default and an archived group', async () => {
      expect((await impact(G.studenti, 'kind=yearly').expect(400)).body).toEqual(NOT_EXACT)
      expect((await impact(G.clenove, 'kind=document').expect(400)).body).toEqual(DOCUMENT_NOT_DESK)
      const bad = await impact(G.studenti, 'kind=weekly&untilMmdd=x&pageSize=1').expect(400)
      expect(bad.body).toEqual(
        invalid([
          'property pageSize should not exist',
          'kind must be one of the following values: permanent, until_date, yearly, months, document',
          'untilMmdd must be an integer number',
        ]),
      )
      expect((await impact(defaultId, 'kind=permanent').expect(409)).body).toEqual(DEFAULT_LOCKED)
      await call('post', archiveOf(G.seniori)).expect(200)
      expect((await impact(G.seniori, 'kind=permanent').expect(409)).body).toEqual(GROUP_ARCHIVED)
    })
  })

  describe('[POST] /pricing/customer-groups/:groupId/archive · /restore', () => {
    it('are centre-admin only; another centre’s group is 404 (XC-3)', async () => {
      for (const url of [archiveOf(G.clenove), restoreOf(G.clenove)]) {
        await expectStaffProtected(ctx.app, 'post', jih(url), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      }
      await expectForeignCentre404(ctx.app, 'post', jih(archiveOf(severDefaultId)))
      await expectForeignCentre404(ctx.app, 'post', jih(restoreOf(severDefaultId)))
    })

    it('archive and restore are idempotent and audited on change only; memberships stay', async () => {
      const archived = await call('post', archiveOf(G.clenove)).expect(200)
      expect(archived.body).toEqual({ ...CLENOVE, archivedAt: expect.any(String) })
      await call('post', archiveOf(G.clenove)).expect(200)
      const restored = await call('post', restoreOf(G.clenove)).expect(200)
      expect(restored.body).toEqual(CLENOVE)
      await call('post', restoreOf(G.clenove)).expect(200)
      expect(await membershipsOf(G.clenove)).toHaveLength(1)
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: actor(),
          entityType: 'CustomerGroup',
          entityId: G.clenove,
          oldValues: { archivedAt: null },
          newValues: { archivedAt: archived.body.archivedAt },
        },
        {
          actorAccountId: actor(),
          entityType: 'CustomerGroup',
          entityId: G.clenove,
          oldValues: { archivedAt: archived.body.archivedAt },
          newValues: { archivedAt: null },
        },
      ])
    })

    it('409 DEFAULT_GROUP_LOCKED archiving the default group; restoring it is a no-op', async () => {
      expect((await call('post', archiveOf(defaultId)).expect(409)).body).toEqual(DEFAULT_LOCKED)
      expect((await call('post', restoreOf(defaultId)).expect(200)).body).toEqual(defaultAnswer())
      expect(await auditEntries()).toEqual([])
    })

    it('409 on a restore into a taken name or past the limit', async () => {
      await call('post', archiveOf(G.vsLiga)).expect(200)
      await create(manualGroup('VŠ LIGA')).expect(201)
      expect((await call('post', restoreOf(G.vsLiga)).expect(409)).body).toEqual(NAME_TAKEN)

      await call('post', archiveOf(G.seniori)).expect(200)
      await fillGroups()
      expect((await call('post', restoreOf(G.seniori)).expect(409)).body).toEqual(LIMIT_REACHED)
    })
  })
})
