import { INestApplication } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { CARD_VIEW_COALESCE_MS, PersonalDataAccessService } from '../../src/audit/personal-data-access.service'
import { ActorContext, ActorContextStore } from '../../src/auth/authorization/actor-context.store'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CentreContextStore } from '../../src/tenancy/centre-context.store'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createCustomerTestApp } from '../customer/customer-app'
import { ALL_MODULES_ON, asApp } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'

const JIH = CENTRE_IDS.jih
const EVA = PEOPLE_IDS.jihCustomer
const PETR = PEOPLE_IDS.walkIn
const AT = '2026-10-30T09:00:00.000Z'
const later = (ms: number) => new Date(new Date(AT).getTime() + ms).toISOString()

/**
 * XC-16, CUS-5, XC-20 (customers design §2.10, ADR draft C): `PersonalDataAccessService` writes append-only rows in the
 * request's tenant transaction. A card view is coalesced per actor and profile per 5 minutes (frozen clock); a support
 * read writes one row per profile with its grant; bts_app may append but never update or delete a row.
 */
describe('PersonalDataAccessService', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let accounts: Record<'reception' | 'admin' | 'platform', string>

  beforeAll(async () => {
    ;({ app, db } = await createCustomerTestApp())
    const id = async (username: TestUsername) =>
      (await db.userAccount.findUniqueOrThrow({ where: { keycloakSubject: TEST_IDENTITIES[username].subject } })).id
    accounts = {
      reception: await id('test-reception'),
      admin: await id('test-centre-admin'),
      platform: await id('test-platform-admin'),
    }
  })

  afterEach(async () => {
    jest.useRealTimers()
    await db.personalDataAccess.deleteMany({ where: { centreId: JIH } })
  })

  afterAll(async () => {
    await app.close()
  })

  const service = () => app.get(PersonalDataAccessService)

  /** Runs `fn` as a request of `username` at jih would: the actor and centre in CLS, one tenant transaction as bts_app. */
  const asRequest = async <T>(
    username: TestUsername,
    actor: Partial<ActorContext>,
    fn: (tx: Parameters<Parameters<TenantDb['run']>[1]>[0]) => Promise<T>,
  ): Promise<T> => {
    const member = await db.staffMember.findFirst({
      where: { centreId: JIH, userAccount: { keycloakSubject: TEST_IDENTITIES[username].subject } },
    })
    return app.get(ClsService).run(() => {
      app.get(CentreContextStore).set({
        id: JIH,
        slug: 'jih',
        timezone: 'Europe/Prague',
        currency: 'CZK',
        status: 'active',
        kind: 'standard',
        trialExpiresAt: null,
        webHost: 'jih.bookthesport.test',
        modules: ALL_MODULES_ON,
      })
      app.get(ActorContextStore).set({
        subject: TEST_IDENTITIES[username].subject,
        email: TEST_IDENTITIES[username].email,
        emailVerified: true,
        twoFactor: true,
        platformAdmin: false,
        staff: member
          ? {
              staffMemberId: member.id,
              userAccountId: member.userAccountId,
              role: member.role === 'centre_admin' ? StaffRoleEnum.CENTRE_ADMIN : StaffRoleEnum.RECEPTION,
              canRefund: member.canRefund,
              canExport: member.canExport,
            }
          : null,
        support: null,
        ...actor,
      })
      return app.get(TenantDb).run(JIH, fn)
    })
  }
  const cardView = (username: TestUsername, profileId: string) =>
    asRequest(username, {}, (tx) => service().recordCardView(tx, profileId))
  const rows = () =>
    db.personalDataAccess.findMany({
      where: { centreId: JIH },
      orderBy: { id: 'asc' },
      omit: { id: true, updatedAt: true },
    })

  describe('recordCardView', () => {
    it('writes one card_view per actor and profile per 5 minutes, at the api clock', async () => {
      freezeDate(AT)
      await cardView('test-reception', EVA)
      await cardView('test-reception', EVA)
      freezeDate(later(CARD_VIEW_COALESCE_MS - 1))
      await cardView('test-reception', EVA)
      const first = {
        centreId: JIH,
        actorAccountId: accounts.reception,
        customerProfileId: EVA,
        supportGrantId: null,
        kind: 'card_view',
        createdAt: new Date(AT),
        deletedAt: null,
      }
      expect(await rows()).toEqual([first])
      freezeDate(later(CARD_VIEW_COALESCE_MS + 1))
      await cardView('test-reception', EVA)
      expect(await rows()).toEqual([first, { ...first, createdAt: new Date(later(CARD_VIEW_COALESCE_MS + 1)) }])
    })

    it('keeps actors and profiles apart within the window', async () => {
      freezeDate(AT)
      await cardView('test-reception', EVA)
      await cardView('test-centre-admin', EVA)
      await cardView('test-reception', PETR)
      expect((await rows()).map((r) => [r.actorAccountId, r.customerProfileId, r.kind])).toEqual([
        [accounts.reception, EVA, 'card_view'],
        [accounts.admin, EVA, 'card_view'],
        [accounts.reception, PETR, 'card_view'],
      ])
    })

    it('fails closed without a staff actor', async () => {
      await expect(
        asRequest('test-platform-admin', { platformAdmin: true }, (tx) => service().recordCardView(tx, EVA)),
      ).rejects.toThrow('A card view needs a staff actor.')
      expect(await rows()).toEqual([])
    })
  })

  describe('recordView (reception-calendar design §2.8)', () => {
    const view = (username: TestUsername, profileId: string, kind: 'hover_view' | 'booking_view') =>
      asRequest(username, {}, (tx) => service().recordView(tx, profileId, kind))
    const viewRow = (kind: string, createdAt: string) => ({
      centreId: JIH,
      actorAccountId: accounts.reception,
      customerProfileId: EVA,
      supportGrantId: null,
      kind,
      createdAt: new Date(createdAt),
      deletedAt: null,
    })

    it('coalesces per actor, profile and kind per 5 minutes: a hover and a panel open each write their own row', async () => {
      freezeDate(AT)
      await view('test-reception', EVA, 'hover_view')
      await view('test-reception', EVA, 'hover_view')
      await view('test-reception', EVA, 'booking_view')
      await cardView('test-reception', EVA)
      freezeDate(later(CARD_VIEW_COALESCE_MS - 1))
      await view('test-reception', EVA, 'booking_view')
      await view('test-reception', EVA, 'hover_view')
      expect(await rows()).toEqual([viewRow('hover_view', AT), viewRow('booking_view', AT), viewRow('card_view', AT)])
      freezeDate(later(CARD_VIEW_COALESCE_MS + 1))
      await view('test-reception', EVA, 'hover_view')
      await view('test-centre-admin', EVA, 'hover_view')
      await view('test-reception', PETR, 'hover_view')
      expect((await rows()).slice(3).map((r) => [r.actorAccountId, r.customerProfileId, r.kind])).toEqual([
        [accounts.reception, EVA, 'hover_view'],
        [accounts.admin, EVA, 'hover_view'],
        [accounts.reception, PETR, 'hover_view'],
      ])
    })

    it('fails closed without a staff actor, also under a support grant', async () => {
      const support = { grantId: 'g', granteeAccountId: accounts.platform, validUntil: new Date(later(60_000)) }
      await expect(
        asRequest('test-platform-admin', { platformAdmin: true }, (tx) => service().recordView(tx, EVA, 'hover_view')),
      ).rejects.toThrow('A desk view needs a staff actor.')
      await expect(
        asRequest('test-platform-admin', { platformAdmin: true, support }, (tx) =>
          service().recordView(tx, EVA, 'booking_view'),
        ),
      ).rejects.toThrow('A desk view needs a staff actor.')
      expect(await rows()).toEqual([])
    })
  })

  describe('recordSupportRead', () => {
    let support: { grantId: string; granteeAccountId: string; validUntil: Date }

    beforeAll(async () => {
      const grant = await db.supportGrant.create({
        data: {
          centreId: JIH,
          granteeAccountId: accounts.platform,
          reason: 'Zákaznice hlásí chybu v kartě',
          approvedAt: new Date(AT),
          validUntil: new Date(later(24 * 3_600_000)),
        },
      })
      support = { grantId: grant.id, granteeAccountId: accounts.platform, validUntil: new Date(later(24 * 3_600_000)) }
    })

    const asSupport = <T>(fn: (tx: Parameters<Parameters<TenantDb['run']>[1]>[0]) => Promise<T>) =>
      asRequest('test-platform-admin', { platformAdmin: true, support }, fn)
    const row = (customerProfileId: string) => ({
      centreId: JIH,
      actorAccountId: accounts.platform,
      customerProfileId,
      supportGrantId: support.grantId,
      kind: 'support_view',
      createdAt: new Date(AT),
      deletedAt: null,
    })

    it('writes one support_view per profile with the actor context grant, never coalesced', async () => {
      freezeDate(AT)
      const read = () => asSupport((tx) => service().recordSupportRead(tx, [EVA, PETR]))
      await read()
      await read()
      expect(await rows()).toEqual([row(EVA), row(PETR), row(EVA), row(PETR)])
    })

    it('logs a card open under a grant as support_view every time, with no coalescing', async () => {
      freezeDate(AT)
      await asSupport((tx) => service().recordCardView(tx, EVA))
      await asSupport((tx) => service().recordCardView(tx, EVA))
      expect(await rows()).toEqual([row(EVA), row(EVA)])
    })

    it('writes nothing for staff or for no profile, and fails closed for anyone else', async () => {
      await asSupport((tx) => service().recordSupportRead(tx, []))
      await asRequest('test-reception', {}, (tx) => service().recordSupportRead(tx, [EVA]))
      await expect(
        asRequest('test-platform-admin', { platformAdmin: true }, (tx) => service().recordSupportRead(tx, [EVA])),
      ).rejects.toThrow('A support view needs a platform admin actor with an active grant.')
      expect(await rows()).toEqual([])
    })
  })

  it('is append-only for bts_app: UPDATE and DELETE are denied', async () => {
    await cardView('test-reception', EVA)
    await expect(
      asApp(db, JIH, (tx) => tx.$executeRaw`UPDATE audit_personal_data_access SET kind = 'export'`),
    ).rejects.toThrow(/permission denied for table audit_personal_data_access/)
    await expect(asApp(db, JIH, (tx) => tx.$executeRaw`DELETE FROM audit_personal_data_access`)).rejects.toThrow(
      /permission denied for table audit_personal_data_access/,
    )
    expect(await rows()).toHaveLength(1)
  })
})
