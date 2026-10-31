import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { GroupJoinRule, GroupMembershipSource, GroupValidityKind } from '../../generated/prisma'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { fromLocalDate } from '../../src/catalogue/availability/local-time'
import { CUSTOMER_PARAM, GROUP_MEMBERSHIPS_PATH, MEMBERSHIP_PARAM, REVOKE_PATH } from '../../src/customer-desk/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { invalid, RECORD_NOT_FOUND } from '../utils/catalogue-items.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { defaultGroupIdOf } from '../utils/pricing.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { createCardTestApp, deskProfile, JIH } from './card-fixtures'
import { customerUrl, deskAudit, deskUrl, jihStaffId } from './desk-fixtures'

const AT = '2026-11-04T09:00:00.000Z'
const TODAY = '2026-11-04'
const EVA = PEOPLE_IDS.evaSvobodova
const G = PRICING_IDS.groups
const grantUrl = (customerId: string) => customerUrl(GROUP_MEMBERSHIPS_PATH, customerId)
const revokeUrl = (customerId: string, membershipId: number) =>
  deskUrl(REVOKE_PATH, { [CUSTOMER_PARAM]: customerId, [MEMBERSHIP_PARAM]: membershipId })
const error = (statusCode: number, code: string, message: string) => ({ statusCode, code, message })
const FORBIDDEN = error(403, 'FORBIDDEN', 'Your role does not allow this.')
const NOT_GRANTABLE = error(
  409,
  'GROUP_NOT_GRANTABLE',
  'Customers join this group automatically or through a membership product.',
)
const DOCUMENT_EXPIRY = error(
  400,
  'INVALID_GROUP_VALIDITY',
  'A document group needs the document’s expiry: today or later, at most 10 years ahead.',
)

/**
 * Customers T5 (design §2.4, §8.3; CUS-3, STU-1, PRC-3): reception grants desk-verified groups, the centre admin manual
 * ones too; a grant into a group the customer holds renews it (200 `renewed`); membership-product and imported rows
 * are managed elsewhere; revoke is idempotent. Validity comes from the group's rule (`defaultValidUntil`); audit
 * entries hold ids, sources and dates only.
 */
describe('CustomerMembershipsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let staff: Record<'reception' | 'admin', string>
  let accounts: Record<'reception' | 'admin', string>
  let jana: string
  let merged: string
  let archived: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const api = () => request(app.getHttpServer())
  const grant = (customerId: string, body: object, username: TestUsername = 'test-reception') =>
    api().post(grantUrl(customerId)).set(getAuthHeader(username)).send(body)
  const revoke = (customerId: string, membershipId: number, username: TestUsername = 'test-reception') =>
    api().post(revokeUrl(customerId, membershipId)).set(getAuthHeader(username))
  const membershipRow = (
    customerProfileId: string,
    groupId: string,
    source: GroupMembershipSource,
    validFrom: string,
    validUntil: string | null = null,
  ) =>
    onJih(
      async (tx) =>
        (
          await tx.customerGroupMembership.create({
            data: {
              centreId: JIH,
              customerProfileId,
              groupId,
              source,
              validFrom: fromLocalDate(validFrom),
              validUntil: validUntil === null ? null : fromLocalDate(validUntil),
            },
          })
        ).id,
    )
  const studentiOf = () =>
    onJih((tx) =>
      tx.customerGroupMembership.findFirstOrThrow({ where: { customerProfileId: EVA, groupId: G.studenti } }),
    )
  const membership = (overrides: object) => ({
    id: expect.any(Number),
    validFrom: TODAY,
    validUntil: null,
    grantedByName: 'Test Reception',
    grantedAt: expect.any(String),
    revocable: true,
    revokedAt: null,
    ...overrides,
  })

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    staff = { reception: await jihStaffId(db, 'test-reception'), admin: await jihStaffId(db, 'test-centre-admin') }
    accounts = {
      reception: await accountIdOf(db, 'test-reception'),
      admin: await accountIdOf(db, 'test-centre-admin'),
    }
    await onJih(async (tx) => {
      jana = await deskProfile(tx, { firstName: 'Jana', lastName: 'Malá', phoneE164: null })
      merged = await deskProfile(tx, { firstName: 'Eva', lastName: 'Svobodová', phoneE164: null })
      await tx.customerProfile.update({ where: { id: merged }, data: { mergedIntoId: EVA, mergedAt: new Date(AT) } })
      archived = (
        await tx.customerGroup.create({
          data: {
            centreId: JIH,
            name: 'Archivovaná',
            sortOrder: 9,
            joinRule: GroupJoinRule.desk_verified,
            validityKind: GroupValidityKind.permanent,
            archivedAt: new Date('2026-10-01T10:00:00.000Z'),
          },
        })
      ).id
    })
  })

  beforeEach(() => {
    freezeDate(AT)
  })

  afterEach(async () => {
    jest.useRealTimers()
    await onJih(async (tx) => {
      await tx.customerGroupMembership.deleteMany({ where: { NOT: { customerProfileId: EVA, groupId: G.studenti } } })
      await tx.customerGroupMembership.updateMany({
        where: { customerProfileId: EVA, groupId: G.studenti },
        data: { validUntil: fromLocalDate('2026-12-31'), grantedByStaffId: null, revokedAt: null },
      })
      await tx.auditLogEntry.deleteMany()
    })
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[POST] ${GROUP_MEMBERSHIPS_PATH}`, () => {
    it('has the staff security matrix', async () => {
      await expectStaffProtected(app, 'post', grantUrl(EVA), { minRole: StaffRoleEnum.RECEPTION })
    })

    it("answers another centre's customer and group, and an unknown customer, with 404", async () => {
      await expectForeignCentre404(app, 'post', grantUrl(PEOPLE_IDS.severCustomer), { groupId: G.seniori })
      await expectForeignCentre404(app, 'post', grantUrl('00000000-0000-4000-8000-000000000000'), {
        groupId: G.seniori,
      })
      const severGroup = await defaultGroupIdOf(db, CENTRE_IDS.sever)
      const res = await grant(EVA, { groupId: severGroup })
      expect({ status: res.status, body: res.body }).toEqual({ status: 404, body: RECORD_NOT_FOUND })
    })

    it('refuses an empty body and fields the desk does not set', async () => {
      const empty = await grant(EVA, {})
      expect({ status: empty.status, body: empty.body }).toEqual({
        status: 400,
        body: invalid(['groupId must be a UUID']),
      })
      const extra = await grant(EVA, {
        groupId: G.seniori,
        validFrom: TODAY,
        source: 'manual',
        revokedAt: AT,
        customerProfileId: EVA,
        grantedByStaffId: staff.admin,
      })
      expect({ status: extra.status, body: extra.body }).toEqual({
        status: 400,
        body: invalid([
          'property validFrom should not exist',
          'property source should not exist',
          'property revokedAt should not exist',
          'property customerProfileId should not exist',
          'property grantedByStaffId should not exist',
        ]),
      })
      const date = await grant(EVA, { groupId: G.studenti, validUntil: '2027-02-30' })
      expect(date.body).toEqual(invalid(['validUntil must be a calendar date YYYY-MM-DD.']))
    })

    it('grants a desk-verified group from today with its permanent validity, then renews it in place', async () => {
      const created = await grant(EVA, { groupId: G.seniori })
      expect({ status: created.status, body: created.body }).toEqual({
        status: 201,
        body: membership({
          groupId: G.seniori,
          groupName: 'Senioři 65+',
          joinRule: 'desk_verified',
          source: 'desk_verified',
          renewed: false,
        }),
      })
      expect(created.headers['cache-control']).toBe('no-store')
      const again = await grant(EVA, { groupId: G.seniori })
      expect({ status: again.status, body: again.body }).toEqual({
        status: 200,
        body: { ...created.body, renewed: true },
      })
      // The same grant again changes nothing: one entry, ids, the source and dates only.
      expect(await deskAudit(db, 'CustomerGroupMembership')).toEqual([
        {
          actorAccountId: accounts.reception,
          entityId: String(created.body.id),
          oldValues: null,
          newValues: {
            customerProfileId: EVA,
            groupId: G.seniori,
            source: 'desk_verified',
            validFrom: TODAY,
            validUntil: null,
            revokedAt: null,
          },
        },
      ])
    })

    it('renews Eva\'s Studenti to the document\'s new expiry ("Ověřit studenta")', async () => {
      const before = await studentiOf()
      const res = await grant(EVA, { groupId: G.studenti, validUntil: '2027-06-30' })
      expect({ status: res.status, body: res.body }).toEqual({
        status: 200,
        body: membership({
          id: before.id,
          groupId: G.studenti,
          groupName: 'Studenti',
          joinRule: 'desk_verified',
          source: 'desk_verified',
          validFrom: '2026-09-01',
          validUntil: '2027-06-30',
          renewed: true,
        }),
      })
      expect(await onJih((tx) => tx.customerGroupMembership.count({ where: { customerProfileId: EVA } }))).toBe(1)
      expect(await deskAudit(db, 'CustomerGroupMembership')).toEqual([
        {
          actorAccountId: accounts.reception,
          entityId: String(before.id),
          // An update keeps the changed fields only.
          oldValues: { validUntil: '2026-12-31', customerProfileId: EVA },
          newValues: { validUntil: '2027-06-30', customerProfileId: EVA },
        },
      ])
    })

    it.each([
      ['no expiry', {}],
      ['an expiry before today', { validUntil: '2026-11-03' }],
      ['an expiry more than 10 years ahead', { validUntil: '2036-11-05' }],
    ])('refuses a document group with %s (400 INVALID_GROUP_VALIDITY)', async (_label, body) => {
      const res = await grant(jana, { groupId: G.studenti, ...body })
      expect({ status: res.status, body: res.body }).toEqual({ status: 400, body: DOCUMENT_EXPIRY })
    })

    it('takes an expiry exactly 10 years ahead, and refuses one for a group that computes its own', async () => {
      const res = await grant(jana, { groupId: G.studenti, validUntil: '2036-11-04' })
      expect({ status: res.status, validUntil: res.body.validUntil }).toEqual({ status: 201, validUntil: '2036-11-04' })
      const own = await grant(jana, { groupId: G.seniori, validUntil: '2027-01-01' })
      expect({ status: own.status, body: own.body }).toEqual({
        status: 400,
        body: error(
          400,
          'INVALID_GROUP_VALIDITY',
          'Only a document group takes an expiry date; this group computes its own.',
        ),
      })
    })

    it('lets only the centre admin grant a manual group (reception 403 FORBIDDEN)', async () => {
      const reception = await grant(jana, { groupId: G.clenove })
      expect({ status: reception.status, body: reception.body }).toEqual({ status: 403, body: FORBIDDEN })
      const admin = await grant(jana, { groupId: G.vsLiga }, 'test-centre-admin')
      expect({ status: admin.status, body: admin.body }).toEqual({
        status: 201,
        body: membership({
          groupId: G.vsLiga,
          groupName: 'VŠ liga',
          joinRule: 'manual',
          source: 'manual',
          validUntil: '2027-06-30',
          grantedByName: 'Test CentreAdmin',
          renewed: false,
        }),
      })
    })

    it('refuses the default group (409 GROUP_NOT_GRANTABLE) and an archived one (409 CUSTOMER_GROUP_ARCHIVED)', async () => {
      const automatic = await grant(jana, { groupId: await defaultGroupIdOf(db, JIH) }, 'test-centre-admin')
      expect({ status: automatic.status, body: automatic.body }).toEqual({ status: 409, body: NOT_GRANTABLE })
      const old = await grant(jana, { groupId: archived })
      expect({ status: old.status, body: old.body }).toEqual({
        status: 409,
        body: error(409, 'CUSTOMER_GROUP_ARCHIVED', 'The customer group is archived.'),
      })
    })

    it.each([GroupMembershipSource.membership, GroupMembershipSource.imported])(
      'refuses to renew a current %s membership (409 GROUP_MEMBERSHIP_MANAGED)',
      async (source) => {
        await membershipRow(jana, G.seniori, source, '2026-10-01')
        const res = await grant(jana, { groupId: G.seniori })
        expect({ status: res.status, body: res.body }).toEqual({
          status: 409,
          body: error(
            409,
            'GROUP_MEMBERSHIP_MANAGED',
            'This membership is managed by a membership product or was imported; revoke it first.',
          ),
        })
      },
    )

    it('inserts a new membership beside an expired or a revoked one', async () => {
      await membershipRow(jana, G.seniori, GroupMembershipSource.desk_verified, '2026-01-01', '2026-11-03')
      const revoked = await membershipRow(jana, G.seniori, GroupMembershipSource.desk_verified, '2026-11-04')
      await onJih((tx) =>
        tx.customerGroupMembership.update({ where: { id: revoked }, data: { revokedAt: new Date(AT) } }),
      )
      const res = await grant(jana, { groupId: G.seniori })
      expect({ status: res.status, renewed: res.body.renewed }).toEqual({ status: 201, renewed: false })
      expect(await onJih((tx) => tx.customerGroupMembership.count({ where: { customerProfileId: jana } }))).toBe(3)
    })

    it('answers 409 GROUP_MEMBERSHIP_OVERLAP when a renewal would overlap a later membership (the exclusion)', async () => {
      await membershipRow(jana, G.seniori, GroupMembershipSource.desk_verified, '2026-10-01', '2026-11-30')
      await membershipRow(jana, G.seniori, GroupMembershipSource.desk_verified, '2026-12-01')
      const res = await grant(jana, { groupId: G.seniori })
      expect({ status: res.status, body: res.body }).toEqual({
        status: 409,
        body: error(409, 'GROUP_MEMBERSHIP_OVERLAP', 'This customer already holds the group for part of that time.'),
      })
      expect(await deskAudit(db, 'CustomerGroupMembership')).toEqual([])
    })

    it('answers a merged profile with 409 CUSTOMER_MERGED and the survivor', async () => {
      const res = await grant(merged, { groupId: G.seniori })
      expect({ status: res.status, code: res.body.code, details: res.body.details }).toEqual({
        status: 409,
        code: 'CUSTOMER_MERGED',
        details: [EVA],
      })
    })
  })

  describe(`[POST] ${REVOKE_PATH}`, () => {
    it('has the staff security matrix', async () => {
      const { id } = await studentiOf()
      await expectStaffProtected(app, 'post', revokeUrl(EVA, id), { minRole: StaffRoleEnum.RECEPTION })
    })

    it("answers another centre's or another customer's membership, and a non-integer id, with 404 / 400", async () => {
      const { id } = await studentiOf()
      const other = await revoke(jana, id)
      expect({ status: other.status, body: other.body }).toEqual({ status: 404, body: RECORD_NOT_FOUND })
      const severGroup = await defaultGroupIdOf(db, CENTRE_IDS.sever)
      const sever = await inCentre(db, CENTRE_IDS.sever, async (tx) =>
        tx.customerGroupMembership.create({
          data: {
            centreId: CENTRE_IDS.sever,
            customerProfileId: PEOPLE_IDS.severCustomer,
            groupId: severGroup,
            source: GroupMembershipSource.manual,
            validFrom: fromLocalDate(TODAY),
          },
        }),
      )
      try {
        await expectForeignCentre404(app, 'post', revokeUrl(EVA, sever.id))
      } finally {
        await inCentre(db, CENTRE_IDS.sever, (tx) => tx.customerGroupMembership.delete({ where: { id: sever.id } }))
      }
      await api()
        .post(deskUrl(REVOKE_PATH, { [CUSTOMER_PARAM]: EVA, [MEMBERSHIP_PARAM]: 'x' }))
        .set(getAuthHeader('test-reception'))
        .expect(400)
    })

    it('revokes now, idempotently, with one audit entry', async () => {
      const { id } = await studentiOf()
      const first = await revoke(EVA, id)
      expect({ status: first.status, body: first.body }).toEqual({
        status: 200,
        body: membership({
          id,
          groupId: G.studenti,
          groupName: 'Studenti',
          joinRule: 'desk_verified',
          source: 'desk_verified',
          validFrom: '2026-09-01',
          validUntil: '2026-12-31',
          grantedByName: null,
          revokedAt: AT,
        }),
      })
      freezeDate('2026-11-04T10:00:00.000Z')
      const again = await revoke(EVA, id)
      expect({ status: again.status, body: again.body }).toEqual({ status: 200, body: first.body })
      expect(await deskAudit(db, 'CustomerGroupMembership')).toEqual([
        {
          actorAccountId: accounts.reception,
          entityId: String(id),
          oldValues: { revokedAt: null, customerProfileId: EVA },
          newValues: { revokedAt: AT, customerProfileId: EVA },
        },
      ])
    })

    it('lets only the centre admin revoke a manual group, and refuses membership-product and default rows', async () => {
      const clenove = await membershipRow(jana, G.clenove, GroupMembershipSource.manual, '2026-01-01')
      const reception = await revoke(jana, clenove)
      expect({ status: reception.status, body: reception.body }).toEqual({ status: 403, body: FORBIDDEN })
      const admin = await revoke(jana, clenove, 'test-centre-admin')
      expect({ status: admin.status, revokedAt: admin.body.revokedAt }).toEqual({ status: 200, revokedAt: AT })
      const product = await membershipRow(jana, G.seniori, GroupMembershipSource.membership, '2026-01-01')
      const managed = await revoke(jana, product, 'test-centre-admin')
      expect({ status: managed.status, body: managed.body }).toEqual({
        status: 409,
        body: error(
          409,
          'GROUP_MEMBERSHIP_MANAGED',
          'This membership comes from a membership product and ends with it.',
        ),
      })
      const automatic = await membershipRow(
        jana,
        await defaultGroupIdOf(db, JIH),
        GroupMembershipSource.manual,
        '2026-01-01',
      )
      const everyone = await revoke(jana, automatic, 'test-centre-admin')
      expect({ status: everyone.status, body: everyone.body }).toEqual({ status: 409, body: NOT_GRANTABLE })
    })

    it('revokes an imported membership (staff revoke it before a renewal)', async () => {
      const imported = await membershipRow(jana, G.seniori, GroupMembershipSource.imported, '2026-01-01')
      const res = await revoke(jana, imported)
      expect({ status: res.status, source: res.body.source, revokedAt: res.body.revokedAt }).toEqual({
        status: 200,
        source: 'imported',
        revokedAt: AT,
      })
      const renewed = await grant(jana, { groupId: G.seniori })
      expect(renewed.status).toBe(201)
    })
  })
})
