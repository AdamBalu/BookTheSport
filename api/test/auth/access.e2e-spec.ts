import { Controller, Get, INestApplication, Module } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TEST_IDENTITIES } from '../../prisma/seed/identities.seed'
import { AuthModule } from '../../src/auth/auth.module'
import { Public } from '../../src/auth/authentication/public.decorator'
import { Access } from '../../src/auth/authorization/access.decorator'
import { ActorContext, ActorContextStore } from '../../src/auth/authorization/actor-context.store'
import { KioskContext, KioskContextStore } from '../../src/auth/authorization/kiosk-context.store'
import { createKioskToken } from '../../src/auth/authorization/kiosk-token'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CustomLogger, LogRecord } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CentreScope } from '../../src/tenancy/centre-scope.decorator'
import { Needs } from '../../src/tenancy/needs.decorator'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { expectOptionalSignIn, expectSignedIn, expectStaffProtected } from '../utils/security.utils'

const PROBE = 'access-probe'
const UNDECLARED = 'access-undeclared'
const SIGNED_IN_PATH = `/${PROBE}/signed-in`
const RECEPTION_PATH = `/${PROBE}/reception`
const ADMIN_PATH = `/${PROBE}/admin`
const UNDECLARED_PATH = `/${UNDECLARED}`
const PUBLIC_CLASS = 'access-public-class'
const OPTIONAL_SCOPE_PATH = '/access-optional-scope'
const PUBLIC_OVERRIDE_PATH = `/${PROBE}/public-override`
const OPTIONAL_SIGN_IN = 'access-optional-sign-in'
const OPTIONAL_SIGN_IN_PATH = `/${OPTIONAL_SIGN_IN}`
const KIOSK = 'access-kiosk'
const KIOSK_PATH = `/${KIOSK}`

/** Spec-local: class-level `Access.staff(centre_admin)` with per-method overrides, answering the actor context. */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@Needs.core()
@Controller(PROBE)
class AccessProbeController {
  constructor(private readonly actors: ActorContextStore) {}

  @Access.signedIn()
  @Get('signed-in')
  signedIn(): ActorContext {
    return this.actors.get()
  }

  @Access.staff(StaffRoleEnum.RECEPTION)
  @Get('reception')
  reception(): ActorContext {
    return this.actors.get()
  }

  @Get('admin')
  admin(): ActorContext {
    return this.actors.get()
  }

  @Public()
  @Get('public-override')
  publicOverride(): string {
    return 'open'
  }
}

/** Spec-local: a `@Public()` class whose method declares `Access.staff` — the method wins, token and staff rules apply. */
@Public()
@Needs.core()
@Controller(PUBLIC_CLASS)
class PublicClassProbeController {
  constructor(private readonly actors: ActorContextStore) {}

  @Get()
  open(): string {
    return 'open'
  }

  @Access.staff(StaffRoleEnum.RECEPTION)
  @Get('staff')
  staff(): ActorContext {
    return this.actors.get()
  }
}

/** Spec-local: `Access.signedIn` on a route explicitly scoped `optional` runs with or without a centre. */
@CentreScope('optional')
@Access.signedIn()
@Needs.core()
@Controller(OPTIONAL_SCOPE_PATH.slice(1))
class OptionalScopeProbeController {
  constructor(private readonly actors: ActorContextStore) {}

  @Get()
  get(): ActorContext {
    return this.actors.get()
  }
}

/** Spec-local: `Access.optionalSignIn()` (customer-booking ADR draft C), answering who the caller is, if anyone. */
@Access.optionalSignIn()
@Needs.core()
@Controller(OPTIONAL_SIGN_IN)
class OptionalSignInProbeController {
  constructor(private readonly actors: ActorContextStore) {}

  @Get()
  get(): { actor: ActorContext | null } {
    return { actor: this.actors.find() }
  }
}

/** Spec-local: `Access.kiosk()` (check-in design §2.7), answering which tablet is calling and that no actor exists. */
@Access.kiosk()
@Needs.core()
@Controller(KIOSK)
class KioskProbeController {
  constructor(
    private readonly kiosks: KioskContextStore,
    private readonly actors: ActorContextStore,
  ) {}

  @Get()
  get(): { kiosk: KioskContext | null; actor: ActorContext | null } {
    return { kiosk: this.kiosks.get(), actor: this.actors.find() }
  }
}

/** Spec-local: neither `@Public()` nor `Access.*`. */
@Needs.core()
@Controller(UNDECLARED)
class UndeclaredProbeController {
  @Get()
  get(): string {
    return 'reached'
  }
}

@Module({
  imports: [AuthModule],
  controllers: [
    AccessProbeController,
    UndeclaredProbeController,
    PublicClassProbeController,
    OptionalScopeProbeController,
    OptionalSignInProbeController,
    KioskProbeController,
  ],
})
class AccessProbeModule {}

interface SeededMember {
  id: string
  accountId: string
}

const staffOf = (member: SeededMember, role: StaffRoleEnum, canRefund = false, canExport = false) => ({
  staffMemberId: member.id,
  userAccountId: member.accountId,
  role,
  canRefund,
  canExport,
})

describe('AccessGuard', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let staffIds: Record<'test-reception' | 'test-reception-refund' | 'test-centre-admin', SeededMember>

  beforeAll(async () => {
    app = await createTestApp({ imports: [AccessProbeModule] })
    db = await seedTestCentres(app)
    await seedIdentities(db)
    const rows = await db.$queryRaw<{ email: string; id: string; accountId: string }[]>`
      SELECT a.email, s.id::text, a.id::text AS "accountId"
      FROM identity_staff_member s JOIN identity_user_account a ON a.id = s.user_account_id`
    const idOf = (identity: keyof typeof staffIds): SeededMember => {
      const row = rows.find((r) => r.email === TEST_IDENTITIES[identity].email)
      return { id: row?.id ?? '', accountId: row?.accountId ?? '' }
    }
    staffIds = {
      'test-reception': idOf('test-reception'),
      'test-reception-refund': idOf('test-reception-refund'),
      'test-centre-admin': idOf('test-centre-admin'),
    }
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const jih = (path: string) => centreUrl('jih', path)

  describe('deny by default', () => {
    it('answers 401 without a token before it looks at the access rule', async () => {
      await expectSignedIn(app, 'get', jih(UNDECLARED_PATH))
    })

    it('answers 403 FORBIDDEN on a route with neither @Public() nor Access.*', async () => {
      const res = await api().get(jih(UNDECLARED_PATH)).set(getAuthHeader('test-centre-admin'))
      expect(res.status).toBe(403)
      expect(res.body).toEqual({ statusCode: 403, code: 'FORBIDDEN', message: 'The route declares no access rule.' })
    })
  })

  describe(`[GET] ${SIGNED_IN_PATH} (Access.signedIn)`, () => {
    it('is protected by a token', async () => {
      await expectSignedIn(app, 'get', jih(SIGNED_IN_PATH))
    })

    it('lets a customer in, with no staff membership', async () => {
      const res = await api().get(jih(SIGNED_IN_PATH)).set(getAuthHeader('test-customer'))
      expect(res.status).toBe(200)
      expect(res.body).toEqual({
        subject: TEST_IDENTITIES['test-customer'].subject,
        email: TEST_IDENTITIES['test-customer'].email,
        emailVerified: true,
        twoFactor: false,
        platformAdmin: false,
        staff: null,
        support: null,
      })
    })

    it('carries an unverified e-mail through to the handler', async () => {
      const res = await api()
        .get(jih(SIGNED_IN_PATH))
        .set(getAuthHeader('test-claimer', { emailVerified: false }))
      expect(res.status).toBe(200)
      expect(res.body).toEqual(expect.objectContaining({ emailVerified: false, staff: null }))
    })

    it('carries the membership of staff signed in at their centre', async () => {
      const res = await api().get(jih(SIGNED_IN_PATH)).set(getAuthHeader('test-reception-refund'))
      expect(res.status).toBe(200)
      expect(res.body).toEqual({
        subject: TEST_IDENTITIES['test-reception-refund'].subject,
        email: TEST_IDENTITIES['test-reception-refund'].email,
        emailVerified: true,
        twoFactor: true,
        platformAdmin: false,
        staff: staffOf(staffIds['test-reception-refund'], StaffRoleEnum.RECEPTION, true, true),
        support: null,
      })
    })

    it('has no membership for the same staff at another centre', async () => {
      const res = await api().get(centreUrl('sever', SIGNED_IN_PATH)).set(getAuthHeader('test-reception'))
      expect(res.status).toBe(200)
      expect(res.body).toEqual(expect.objectContaining({ twoFactor: true, staff: null }))
    })

    it('marks a platform admin only after two factors (XC-20)', async () => {
      const withOtp = await api().get(jih(SIGNED_IN_PATH)).set(getAuthHeader('test-platform-admin'))
      expect(withOtp.body).toEqual(expect.objectContaining({ twoFactor: true, platformAdmin: true, staff: null }))
      const withoutOtp = await api()
        .get(jih(SIGNED_IN_PATH))
        .set(getAuthHeader('test-platform-admin', { twoFactor: false }))
      expect(withoutOtp.body).toEqual(expect.objectContaining({ twoFactor: false, platformAdmin: false }))
    })
  })

  describe(`[GET] ${RECEPTION_PATH} (Access.staff(reception), method override)`, () => {
    it('has the full staff security matrix', async () => {
      await expectStaffProtected(app, 'get', jih(RECEPTION_PATH), { minRole: StaffRoleEnum.RECEPTION })
    })

    it('answers 403 TWO_FACTOR_REQUIRED to staff without otp in amr (XC-15)', async () => {
      const res = await api()
        .get(jih(RECEPTION_PATH))
        .set(getAuthHeader('test-reception', { twoFactor: false }))
      expect(res.status).toBe(403)
      expect(res.body).toEqual({
        statusCode: 403,
        code: 'TWO_FACTOR_REQUIRED',
        message: 'Staff routes require a sign-in with two factors.',
      })
    })

    it('lets reception and a centre admin in (centre_admin includes reception)', async () => {
      const reception = await api().get(jih(RECEPTION_PATH)).set(getAuthHeader('test-reception'))
      expect(reception.status).toBe(200)
      expect(reception.body.staff).toEqual(staffOf(staffIds['test-reception'], StaffRoleEnum.RECEPTION))
      const admin = await api().get(jih(RECEPTION_PATH)).set(getAuthHeader('test-centre-admin'))
      expect(admin.status).toBe(200)
      expect(admin.body.staff).toEqual(staffOf(staffIds['test-centre-admin'], StaffRoleEnum.CENTRE_ADMIN))
    })

    it('answers staff of another centre exactly like a route that does not exist (XC-3)', async () => {
      const foreign = await api().get(centreUrl('sever', RECEPTION_PATH)).set(getAuthHeader('test-reception'))
      const missing = await api()
        .get(centreUrl('sever', `/${PROBE}/no-such-route`))
        .set(getAuthHeader('test-reception'))
      expect(foreign.status).toBe(404)
      expect(foreign.body).toEqual({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: `Cannot GET ${centreUrl('sever', RECEPTION_PATH)}`,
      })
      expect(missing.body).toEqual({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: `Cannot GET ${centreUrl('sever', `/${PROBE}/no-such-route`)}`,
      })
    })

    it('revokes at once: a deactivated member with a still-valid token gets 404 on the next request', async () => {
      const token = getAuthHeader('test-reception-refund')
      await api().get(jih(RECEPTION_PATH)).set(token).expect(200)
      await db.staffMember.update({
        where: { id: staffIds['test-reception-refund'].id },
        data: { deactivatedAt: new Date() },
      })
      try {
        const res = await api().get(jih(RECEPTION_PATH)).set(token)
        expect(res.status).toBe(404)
        expect(res.body.code).toBe('NOT_FOUND')
        const signedIn = await api().get(jih(SIGNED_IN_PATH)).set(token)
        expect(signedIn.body.staff).toBeNull()
      } finally {
        await db.staffMember.update({
          where: { id: staffIds['test-reception-refund'].id },
          data: { deactivatedAt: null },
        })
      }
    })
  })

  describe(`[GET] ${ADMIN_PATH} (Access.staff(centre_admin), class level)`, () => {
    it('has the full staff security matrix, reception included', async () => {
      await expectStaffProtected(app, 'get', jih(ADMIN_PATH), { minRole: StaffRoleEnum.CENTRE_ADMIN })
    })

    it('answers 403 FORBIDDEN to reception with two factors', async () => {
      const res = await api().get(jih(ADMIN_PATH)).set(getAuthHeader('test-reception-refund'))
      expect(res.status).toBe(403)
      expect(res.body).toEqual({ statusCode: 403, code: 'FORBIDDEN', message: 'Your role does not allow this.' })
    })

    it('lets the centre admin in', async () => {
      const res = await api().get(jih(ADMIN_PATH)).set(getAuthHeader('test-centre-admin'))
      expect(res.status).toBe(200)
      expect(res.body.staff).toEqual(staffOf(staffIds['test-centre-admin'], StaffRoleEnum.CENTRE_ADMIN))
    })
  })
  describe('precedence: the method declaration overrides the class one, whichever key', () => {
    it('a method-level @Public() on an Access.staff class needs no token', async () => {
      const res = await api().get(jih(PUBLIC_OVERRIDE_PATH))
      expect(res.status).toBe(200)
      expect(res.text).toBe('open')
    })

    it('an undecorated method of a @Public() class stays public', async () => {
      await api()
        .get(jih(`/${PUBLIC_CLASS}`))
        .expect(200)
    })

    it('a method-level Access.staff on a @Public() class applies the staff rules', async () => {
      await expectStaffProtected(app, 'get', jih(`/${PUBLIC_CLASS}/staff`), { minRole: StaffRoleEnum.RECEPTION })
      const res = await api()
        .get(jih(`/${PUBLIC_CLASS}/staff`))
        .set(getAuthHeader('test-reception'))
      expect(res.status).toBe(200)
      expect(res.body.staff).toEqual(staffOf(staffIds['test-reception'], StaffRoleEnum.RECEPTION))
    })
  })

  describe('Access.signedIn on an explicitly optional centre scope', () => {
    it('runs without a centre, with no staff membership', async () => {
      const res = await api().get(OPTIONAL_SCOPE_PATH).set(getAuthHeader('test-reception'))
      expect(res.status).toBe(200)
      expect(res.body).toEqual(expect.objectContaining({ twoFactor: true, staff: null }))
    })

    it('reads the membership when a centre resolves', async () => {
      const res = await api().get(jih(OPTIONAL_SCOPE_PATH)).set(getAuthHeader('test-reception'))
      expect(res.status).toBe(200)
      expect(res.body.staff).toEqual(staffOf(staffIds['test-reception'], StaffRoleEnum.RECEPTION))
    })

    it('still needs a token', async () => {
      await expectSignedIn(app, 'get', OPTIONAL_SCOPE_PATH)
    })
  })

  describe(`[GET] ${OPTIONAL_SIGN_IN_PATH} (Access.optionalSignIn)`, () => {
    it('answers a guest without a token, and 401 to a garbage, expired or empty token (never a silent guest)', async () => {
      await expectOptionalSignIn(app, 'get', jih(OPTIONAL_SIGN_IN_PATH))
    })

    it('treats a request without an Authorization header as a guest: no actor', async () => {
      const res = await api().get(jih(OPTIONAL_SIGN_IN_PATH))
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ actor: null })
    })

    it('knows a customer with a valid token, exactly as Access.signedIn does', async () => {
      const res = await api().get(jih(OPTIONAL_SIGN_IN_PATH)).set(getAuthHeader('test-customer'))
      expect(res.status).toBe(200)
      expect(res.body).toEqual({
        actor: {
          subject: TEST_IDENTITIES['test-customer'].subject,
          email: TEST_IDENTITIES['test-customer'].email,
          emailVerified: true,
          twoFactor: false,
          platformAdmin: false,
          staff: null,
          support: null,
        },
      })
    })

    it('carries the membership of staff signed in at their centre', async () => {
      const res = await api().get(jih(OPTIONAL_SIGN_IN_PATH)).set(getAuthHeader('test-reception'))
      expect(res.status).toBe(200)
      expect(res.body.actor).toEqual(
        expect.objectContaining({
          twoFactor: true,
          staff: staffOf(staffIds['test-reception'], StaffRoleEnum.RECEPTION),
        }),
      )
    })

    it('answers 401 UNAUTHORIZED to an expired token instead of downgrading it to a guest', async () => {
      const res = await api()
        .get(jih(OPTIONAL_SIGN_IN_PATH))
        .set(getAuthHeader('test-customer', { expired: true }))
      expect(res.status).toBe(401)
      expect(res.body).toEqual(expect.objectContaining({ statusCode: 401, code: 'UNAUTHORIZED' }))
    })

    it('still needs a centre: no centre resolves → 404 CENTRE_NOT_FOUND, with or without a token', async () => {
      for (const headers of [{}, getAuthHeader('test-customer')]) {
        const res = await api().get(OPTIONAL_SIGN_IN_PATH).set(headers)
        expect(res.status).toBe(404)
        expect(res.body.code).toBe('CENTRE_NOT_FOUND')
      }
    })
  })

  describe(`[GET] ${KIOSK_PATH} (Access.kiosk)`, () => {
    const UNAUTHORIZED = { statusCode: 401, code: 'UNAUTHORIZED', message: 'The kiosk is not paired.' }
    let jihToken: string
    let jihKioskId: string
    let revokedToken: string
    let severToken: string

    const kioskAt = async (centreId: string, createdByStaffId: string, revokedAt: Date | null = null) => {
      const { token, hash } = createKioskToken()
      const { id } = await inCentre(db, centreId, (tx) =>
        tx.checkInKiosk.create({ data: { centreId, tokenHash: hash, createdByStaffId, revokedAt } }),
      )
      return { token, id }
    }

    beforeAll(async () => {
      const jihStaff = staffIds['test-centre-admin'].id
      const jih = await kioskAt(CENTRE_IDS.jih, jihStaff)
      jihToken = jih.token
      jihKioskId = jih.id
      revokedToken = (await kioskAt(CENTRE_IDS.jih, jihStaff, new Date())).token
      const severStaff = await inCentre(db, CENTRE_IDS.sever, (tx) =>
        tx.staffMember.findFirstOrThrow({ where: { centreId: CENTRE_IDS.sever }, select: { id: true } }),
      )
      severToken = (await kioskAt(CENTRE_IDS.sever, severStaff.id)).token
    })

    afterEach(() => {
      jest.restoreAllMocks()
    })

    it('lets a live kiosk of this centre in: the kiosk context is set, the actor stays empty', async () => {
      const res = await api().get(jih(KIOSK_PATH)).set({ 'X-Kiosk-Token': jihToken })
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ kiosk: { kioskId: jihKioskId }, actor: null })
    })

    it('answers one 401 to a missing, empty, unknown, revoked or foreign-centre token', async () => {
      const unknown = createKioskToken().token
      const cases: Record<string, string>[] = [
        {},
        { 'X-Kiosk-Token': '' },
        { 'X-Kiosk-Token': unknown },
        { 'X-Kiosk-Token': revokedToken },
        { 'X-Kiosk-Token': severToken },
      ]
      for (const headers of cases) {
        const res = await api().get(jih(KIOSK_PATH)).set(headers)
        expect({ status: res.status, body: res.body as unknown }).toEqual({ status: 401, body: UNAUTHORIZED })
      }
      // The other way round: a jih token on sever is unknown too (XC-3).
      const foreign = await api().get(centreUrl('sever', KIOSK_PATH)).set({ 'X-Kiosk-Token': jihToken })
      expect({ status: foreign.status, body: foreign.body as unknown }).toEqual({ status: 401, body: UNAUTHORIZED })
    })

    it('answers 401 to a staff or a customer JWT alone', async () => {
      for (const identity of ['test-centre-admin', 'test-customer', 'test-platform-admin'] as const) {
        const res = await api().get(jih(KIOSK_PATH)).set(getAuthHeader(identity))
        expect({ status: res.status, body: res.body as unknown }).toEqual({ status: 401, body: UNAUTHORIZED })
      }
    })

    it('a kiosk token opens no other route, as a header or as a bearer token', async () => {
      for (const path of [RECEPTION_PATH, ADMIN_PATH, SIGNED_IN_PATH]) {
        for (const headers of [{ 'X-Kiosk-Token': jihToken }, { Authorization: `Bearer ${jihToken}` }]) {
          const res = await api().get(jih(path)).set(headers)
          expect({ path, status: res.status }).toEqual({ path, status: 401 })
        }
      }
    })

    it('still needs a centre: no centre resolves → 404 CENTRE_NOT_FOUND', async () => {
      const res = await api().get(KIOSK_PATH).set({ 'X-Kiosk-Token': jihToken })
      expect(res.status).toBe(404)
      expect(res.body.code).toBe('CENTRE_NOT_FOUND')
    })

    it('redacts the header in the request log', async () => {
      const log = jest.spyOn(app.get(CustomLogger), 'log')
      await api().get(jih(KIOSK_PATH)).set({ 'X-Kiosk-Token': jihToken }).expect(200)
      const records = log.mock.calls.map(([record]) => record as LogRecord)
      const start = records.find((record) => record.code === 'REQUEST_START')
      expect(start?.headers).toEqual(expect.objectContaining({ 'x-kiosk-token': '[REDACTED]' }))
      expect(JSON.stringify(records)).not.toContain(jihToken)
    })
  })
})
