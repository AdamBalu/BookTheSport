import { INestApplication } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import request from 'supertest'

import { ActorKind, CentreKind, Language, StaffRole, TrialStatus } from '../../../generated/prisma'
import { AppConfigService } from '../../../src/config/app-config.service'
import { ConfigSchema } from '../../../src/config/schema'
import { HEALTH_PATH } from '../../../src/health/health.controller'
import { CustomLogger, LogRecord } from '../../../src/logging/logger.service'
import { PlatformDb } from '../../../src/platform/db/platform-db.service'
import { TRIAL_CONFIG_PATH, TRIAL_TOKEN_HEADER, TRIALS_TAG } from '../../../src/platform/trials/config'
import { TrialProvisioningRunner } from '../../../src/platform/trials/trial-provisioning.runner'
import { ExtendedPrismaClient } from '../../../src/prisma/prisma.client'
import { createTestApp } from '../../create-app'
import { keycloakAdminFake } from '../../mocks/keycloak-admin.mock'
import { turnstileFake } from '../../mocks/turnstile.mock'
import { ownerDb } from '../../test-db'
import { platformHost } from '../../utils/auth.utils'
import { TEST_BASE_DOMAIN } from '../../utils/centre.utils'

const TRIALS = `/${TRIALS_TAG}`
const CONFIG = `${TRIALS}/${TRIAL_CONFIG_PATH}`
/** test/config/.env.test */
const ACCOUNT_DOMAIN = 'trial.bookthesport.test'
const SITE_ORIGIN = 'http://localhost:8788'
const LIFETIME_MS = 14 * 86_400_000
const SYMBOL = '[23456789abcdefghjkmnpqrstvwxyz]'
const TOKEN = new RegExp(`^${SYMBOL}{6}$`)
const PASSWORD = new RegExp(`^${SYMBOL}{4}-${SYMBOL}{4}-${SYMBOL}{4}$`)
const NAME = 'Hala Přední Kopanina'
const BODY = { centreName: NAME, language: 'cs', turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX' }

interface Created {
  trialId: string
  statusToken: string
  status: string
  username: string
  password: string
  url: string
  expiresAt: string
}

const tokenOf = (created: Created): string => created.username.split('@')[0] ?? ''

/** The app's own config with some values replaced, as the Joi schema would read them. */
const configWith = (overrides: Record<string, unknown>): AppConfigService => {
  const { value } = ConfigSchema.validate({ ...process.env, ...overrides }, { allowUnknown: true })
  return new AppConfigService(new ConfigService(value as Record<string, unknown>))
}

/** Trial design §2, §6 (PLT-5): the anonymous signup, its status poll, and the background provisioning. */
describe('TrialsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    app = await createTestApp()
    db = ownerDb(app)
  })

  beforeEach(async () => {
    await app.get(TrialProvisioningRunner).idle()
    // Every case starts under the caps: one client (the loopback address) may start three a day.
    await db.trialSignup.deleteMany()
    keycloakAdminFake.reset()
    turnstileFake.reset()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await app.get(TrialProvisioningRunner).idle()
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const start = (body: object = BODY) => api().post(TRIALS).set('Host', platformHost).send(body)
  const poll = (trialId: string, token?: string) => {
    const req = api().get(`${TRIALS}/${trialId}`).set('Host', platformHost)
    return token === undefined ? req : req.set(TRIAL_TOKEN_HEADER, token)
  }
  const started = async (body: object = BODY): Promise<Created> => {
    const res = await start(body).expect(202)
    return res.body as Created
  }
  const provisioned = () => app.get(TrialProvisioningRunner).idle()
  const otherClients = (count: number, data: { status: TrialStatus; createdAt: Date; updatedAt?: Date }) =>
    db.trialSignup.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        clientHash: randomBytes(32),
        statusTokenHash: randomBytes(32),
        centreName: `Jiná hala ${String(i)}`,
        language: Language.cs,
        slugToken: `cap${randomUUID().slice(0, 8)}`,
        ...data,
      })),
    })

  describe('[POST] /trials', () => {
    it('answers 202 with the credentials once, stores neither the password nor the token, and logs neither', async () => {
      const log = jest.spyOn(app.get(CustomLogger), 'log')
      const res = await start().expect(202)
      expect(res.headers['cache-control']).toBe('no-store')
      const created = res.body as Created
      const token = tokenOf(created)
      expect(token).toMatch(TOKEN)
      expect(created).toEqual({
        trialId: expect.any(String),
        statusToken: expect.any(String),
        status: 'provisioning',
        username: `${token}@${ACCOUNT_DOMAIN}`,
        password: expect.stringMatching(PASSWORD),
        url: `http://trial-${token}.${TEST_BASE_DOMAIN}/`,
        expiresAt: expect.any(String),
      })
      expect(Buffer.from(created.statusToken, 'base64url')).toHaveLength(32)

      const row = await db.trialSignup.findUniqueOrThrow({ where: { id: created.trialId } })
      expect(row).toMatchObject({ centreName: NAME, language: Language.cs, slugToken: token, failureCode: null })
      expect(new Date(created.expiresAt).getTime()).toBe(row.createdAt.getTime() + LIFETIME_MS)
      expect(Buffer.from(row.statusTokenHash)).toEqual(createHash('sha256').update(created.statusToken).digest())
      expect(row.clientHash).toHaveLength(32)
      const stored = JSON.stringify({ ...row, clientHash: Buffer.from(row.clientHash).toString('hex') })
      expect(stored).not.toContain(created.password)
      expect(stored).not.toContain('127.0.0.1')

      // Trial design §3.1: verified, a permanent password, no required action, no realm role.
      expect(keycloakAdminFake.createdUsers).toEqual([
        {
          username: created.username,
          email: created.username,
          emailVerified: true,
          enabled: false,
          requiredActions: [],
          firstName: 'Správce',
          lastName: 'centra',
          attributes: { locale: ['cs'] },
          credentials: [{ type: 'password', value: created.password, temporary: false }],
        },
      ])
      expect(row.keycloakSubject).toEqual(expect.any(String))
      const user = keycloakAdminFake.users.get(row.keycloakSubject ?? '')
      expect(user).toMatchObject({ email: created.username, realmRoles: [], credentials: ['password'] })
      expect(turnstileFake.requests).toEqual([
        { secret: 'test-turnstile-secret-throwaway', response: BODY.turnstileToken },
      ])

      // S7: LOG_BODY_ENABLED=true in tests, and still no body, credential or name is logged.
      const logged = JSON.stringify(log.mock.calls.map(([record]) => record as LogRecord))
      expect(logged).toContain('TRIAL_CREATED')
      for (const secret of [created.password, created.statusToken, NAME, BODY.turnstileToken])
        expect(logged).not.toContain(secret)
      await provisioned()
    })

    it('provisions the trial to ready: a trial centre, its confined admin account, the sample and its hosts', async () => {
      const created = await started()
      await provisioned()
      const token = tokenOf(created)

      const status = await poll(created.trialId, created.statusToken).expect(200)
      expect(status.headers['cache-control']).toBe('no-store')
      expect(status.body).toEqual({ status: 'ready', url: created.url, expiresAt: created.expiresAt })

      const signup = await db.trialSignup.findUniqueOrThrow({ where: { id: created.trialId } })
      expect(signup).toMatchObject({ status: TrialStatus.ready, failureCode: null, readyAt: expect.any(Date) })
      const centre = await db.centre.findUniqueOrThrow({ where: { id: signup.centreId ?? '' } })
      expect(centre).toMatchObject({
        kind: CentreKind.trial,
        slug: `trial-${token}`,
        name: NAME,
        defaultLanguage: Language.cs,
        customDomain: null,
        trialExpiresAt: new Date(created.expiresAt),
      })
      const account = await db.userAccount.findUniqueOrThrow({
        where: { keycloakSubject: signup.keycloakSubject ?? '' },
      })
      expect(account).toMatchObject({ email: created.username, trialCentreId: centre.id })
      expect(
        await db.staffMember.findMany({
          where: { centreId: centre.id },
          select: { userAccountId: true, role: true, canRefund: true, canExport: true, activatedAt: true },
        }),
      ).toEqual([
        {
          userAccountId: account.id,
          role: StaffRole.centre_admin,
          canRefund: true,
          canExport: true,
          activatedAt: expect.any(Date),
        },
      ])
      // The system actor (no platform admin is faked): the centre's creation and the admin's membership.
      const entries = await db.auditLogEntry.findMany({
        where: { OR: [{ entityId: centre.id }, { centreId: centre.id, entityType: 'StaffMember' }] },
        select: { centreId: true, entityType: true, actorKind: true, actorAccountId: true },
        orderBy: { id: 'asc' },
      })
      expect(entries).toEqual([
        { centreId: null, entityType: 'Centre', actorKind: ActorKind.system, actorAccountId: null },
        { centreId: centre.id, entityType: 'StaffMember', actorKind: ActorKind.system, actorAccountId: null },
      ])
      // The sample writer ran (its own spec covers the content): the trial has bookings.
      expect(await db.booking.count({ where: { centreId: centre.id } })).toBeGreaterThan(0)
      // Step 7: only now may the account sign in; the user is sent back whole, its locale kept.
      expect(keycloakAdminFake.users.get(signup.keycloakSubject ?? '')?.enabled).toBe(true)
      expect(keycloakAdminFake.updatedUsers).toEqual([
        expect.objectContaining({
          id: signup.keycloakSubject,
          email: created.username,
          enabled: true,
          attributes: { locale: ['cs'] },
        }),
      ])
      // Step 6: the web client may return to the trial's host after sign-in.
      const web = Object.values(keycloakAdminFake.clients).find((client) => client.clientId === 'test-web')
      expect(web?.redirectUris).toContain(`http://trial-${token}.${TEST_BASE_DOMAIN}/*`)
    }, 60_000)

    it('provisions two signups started at once into two distinct centres, each with its own account', async () => {
      const [first, second] = await Promise.all([started(), started({ ...BODY, centreName: 'Sportcentrum Druhé' })])
      await provisioned()
      const signups = await db.trialSignup.findMany({
        where: { id: { in: [first.trialId, second.trialId] } },
        include: { centre: { include: { trialAccounts: { select: { email: true } } } } },
      })
      expect(signups.map((signup) => signup.status)).toEqual([TrialStatus.ready, TrialStatus.ready])
      const centreIds = new Set(signups.map((signup) => signup.centreId))
      expect(centreIds.size).toBe(2)
      expect(
        signups
          .map((signup) => ({ name: signup.centre?.name, accounts: signup.centre?.trialAccounts }))
          .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')),
      ).toEqual([
        { name: NAME, accounts: [{ email: first.username }] },
        { name: 'Sportcentrum Druhé', accounts: [{ email: second.username }] },
      ])
    }, 90_000)

    it('keeps the account disabled until it is confined to its trial and a member there (review HIGH 1)', async () => {
      let release = (): void => undefined
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      let reached = (): void => undefined
      const atEnable = new Promise<void>((resolve) => {
        reached = resolve
      })
      const seen: unknown[] = []
      keycloakAdminFake.beforeCall = async (operation, userId) => {
        if (operation !== 'GET /users/:id' || userId === undefined) return
        const account = await db.userAccount.findUnique({ where: { keycloakSubject: userId } })
        const signup = await db.trialSignup.findFirstOrThrow({ where: { keycloakSubject: userId } })
        seen.push({
          enabled: keycloakAdminFake.users.get(userId)?.enabled,
          confined: account !== null && account.trialCentreId !== null && account.trialCentreId === signup.centreId,
          members: await db.staffMember.count({ where: { userAccountId: account?.id ?? randomUUID() } }),
          status: signup.status,
        })
        reached()
        await gate
      }

      const created = await started()
      const { keycloakSubject } = await db.trialSignup.findUniqueOrThrow({ where: { id: created.trialId } })
      const subject = keycloakSubject ?? ''
      // Right after the 202 the credentials sign in nowhere: Keycloak refuses a disabled user's password.
      expect(keycloakAdminFake.users.get(subject)?.enabled).toBe(false)
      await atEnable
      expect(seen).toEqual([{ enabled: false, confined: true, members: 1, status: TrialStatus.provisioning }])
      await poll(created.trialId, created.statusToken).expect(200, {
        status: 'provisioning',
        url: created.url,
        expiresAt: created.expiresAt,
      })
      expect(keycloakAdminFake.users.get(subject)?.enabled).toBe(false)

      release()
      await provisioned()
      expect(keycloakAdminFake.users.get(subject)?.enabled).toBe(true)
      await poll(created.trialId, created.statusToken).expect(200, {
        status: 'ready',
        url: created.url,
        expiresAt: created.expiresAt,
      })
    }, 60_000)

    it('creates exactly TRIAL_MAX_PER_CLIENT_DAY trials from a burst of one client (review MEDIUM 3)', async () => {
      const answers = await Promise.all(Array.from({ length: 6 }, () => start()))
      expect(answers.map((res) => res.status).sort()).toEqual([202, 202, 202, 429, 429, 429])
      for (const res of answers.filter((answer) => answer.status === 429))
        expect((res.body as { code: string }).code).toBe('TRIAL_LIMIT_CLIENT')
      expect(await db.trialSignup.count()).toBe(3)
      expect(keycloakAdminFake.createdUsers).toHaveLength(3)
      await provisioned()
    }, 90_000)

    it('creates exactly one trial from two at once with one active place left (review MEDIUM 3)', async () => {
      await otherClients(299, { status: TrialStatus.ready, createdAt: new Date(Date.now() - 2 * 3_600_000) })
      const answers = await Promise.all([start(), start()])
      expect(answers.map((res) => res.status).sort()).toEqual([202, 429])
      expect(answers.find((res) => res.status === 429)?.body).toEqual({
        statusCode: 429,
        code: 'TRIAL_CAPACITY_REACHED',
        message: 'No more trials can start at the moment.',
      })
      expect(await db.trialSignup.count()).toBe(300)
      await provisioned()
    }, 60_000)

    it('deletes the account again and fails the signup when its subject cannot be saved (review MEDIUM 2)', async () => {
      const platformDb = app.get(PlatformDb)
      const run = platformDb.run.bind(platformDb)
      let calls = 0
      jest.spyOn(platformDb, 'run').mockImplementation((...args: Parameters<typeof run>) => {
        calls += 1
        // The first step reserves the row; the second records the subject, and fails here.
        if (calls === 2) return Promise.reject(new Error('connection lost'))
        return run(...args)
      })

      await start().expect(503, { statusCode: 503, code: 'IDENTITY_UNAVAILABLE', message: 'Service unavailable.' })

      expect(keycloakAdminFake.createdUsers).toHaveLength(1)
      expect(keycloakAdminFake.findByEmail(String(keycloakAdminFake.createdUsers[0]?.email))).toBeUndefined()
      expect(
        await db.trialSignup.findMany({ select: { status: true, failureCode: true, keycloakSubject: true } }),
      ).toEqual([{ status: TrialStatus.failed, failureCode: 'PROVISIONING_FAILED', keycloakSubject: null }])
    })

    it('refuses an empty body, an unknown field and a bad name with 400, and creates nothing', async () => {
      const empty = await start({}).expect(400)
      expect((empty.body as { details: string[] }).details).toEqual([
        'centreName must be longer than or equal to 2 characters',
        'centreName must be a string',
        'language must be one of the following values: cs, en',
        'turnstileToken must be longer than or equal to 1 characters',
        'turnstileToken must be a string',
      ])
      const extra = await start({ ...BODY, admin: true }).expect(400)
      expect((extra.body as { details: string[] }).details).toEqual(['property admin should not exist'])
      const short = await start({ ...BODY, centreName: '  A  ' }).expect(400)
      expect((short.body as { details: string[] }).details).toEqual([
        'centreName must be longer than or equal to 2 characters',
      ])
      const long = await start({ ...BODY, centreName: 'x'.repeat(81) }).expect(400)
      expect((long.body as { details: string[] }).details).toEqual([
        'centreName must be shorter than or equal to 80 characters',
      ])
      const control = await start({ ...BODY, centreName: 'Hala\u0000X' }).expect(400)
      expect((control.body as { details: string[] }).details).toEqual([
        'centreName must not contain control characters.',
      ])
      expect(await db.trialSignup.count()).toBe(0)
      expect(turnstileFake.requests).toEqual([])
    })

    it.each([
      ['rejected by Cloudflare', 'reject'],
      ['solved on another site', 'otherHost'],
      ['solved for another action', 'otherAction'],
    ] as const)('answers 400 TRIAL_CHALLENGE_FAILED for a token %s', async (_case, mode) => {
      turnstileFake.mode = mode
      await start().expect(400, {
        statusCode: 400,
        code: 'TRIAL_CHALLENGE_FAILED',
        message: 'The challenge was not passed.',
      })
      expect(await db.trialSignup.count()).toBe(0)
      expect(keycloakAdminFake.createdUsers).toEqual([])
    })

    it('fails closed with 503 when Turnstile cannot be asked', async () => {
      turnstileFake.mode = 'down'
      await start().expect(503, {
        statusCode: 503,
        code: 'TRIAL_CHALLENGE_UNAVAILABLE',
        message: 'Service unavailable.',
      })
      expect(await db.trialSignup.count()).toBe(0)
    })

    it('answers the honeypot a decoy 202 and does nothing: no challenge, no row, no account', async () => {
      const res = await start({ ...BODY, website: 'http://spam.example' }).expect(202)
      const decoy = res.body as Created
      expect(decoy).toEqual({
        trialId: expect.any(String),
        statusToken: expect.any(String),
        status: 'provisioning',
        username: expect.stringMatching(new RegExp(`^${SYMBOL}{6}@${ACCOUNT_DOMAIN.replace(/\./g, '\\.')}$`)),
        password: expect.stringMatching(PASSWORD),
        url: `http://trial-${tokenOf(decoy)}.${TEST_BASE_DOMAIN}/`,
        expiresAt: expect.any(String),
      })
      expect(await db.trialSignup.count()).toBe(0)
      expect(turnstileFake.requests).toEqual([])
      expect(keycloakAdminFake.createdUsers).toEqual([])
      await poll(decoy.trialId, decoy.statusToken).expect(404)
    })

    it('answers 429 TRIAL_LIMIT_CLIENT to a client past three trials a day', async () => {
      for (let i = 0; i < 3; i++) await started()
      await start().expect(429, {
        statusCode: 429,
        code: 'TRIAL_LIMIT_CLIENT',
        message: 'This client has started as many trials as a day allows.',
      })
      expect(await db.trialSignup.count()).toBe(3)
      await provisioned()
    }, 60_000)

    it('answers 429 TRIAL_CAPACITY_REACHED at 300 active trials, counting no failed one', async () => {
      const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000)
      await otherClients(299, { status: TrialStatus.ready, createdAt: twoHoursAgo })
      await otherClients(5, { status: TrialStatus.failed, createdAt: twoHoursAgo })
      await started()
      await start().expect(429, {
        statusCode: 429,
        code: 'TRIAL_CAPACITY_REACHED',
        message: 'No more trials can start at the moment.',
      })
      await provisioned()
    }, 60_000)

    it('answers 429 TRIAL_CAPACITY_REACHED at 60 trials started in the last hour, failed ones included', async () => {
      await otherClients(60, { status: TrialStatus.failed, createdAt: new Date(Date.now() - 30 * 60_000) })
      await start().expect(429)
      expect(await db.trialSignup.count()).toBe(60)
    })

    it('answers 503 IDENTITY_UNAVAILABLE when Keycloak fails, and the signup is failed', async () => {
      keycloakAdminFake.down = true
      await start().expect(503, { statusCode: 503, code: 'IDENTITY_UNAVAILABLE', message: 'Service unavailable.' })
      expect(await db.trialSignup.findMany({ select: { status: true, failureCode: true } })).toEqual([
        { status: TrialStatus.failed, failureCode: 'IDENTITY_UNAVAILABLE' },
      ])
    })

    it('answers 404 on any host but PLATFORM_HOST', async () => {
      await api().post(TRIALS).set('Host', `jih.${TEST_BASE_DOMAIN}`).send(BODY).expect(404)
      await api().post(TRIALS).send(BODY).expect(404)
      await api().get(CONFIG).set('Host', `jih.${TEST_BASE_DOMAIN}`).expect(404)
      expect(await db.trialSignup.count()).toBe(0)
    })
  })

  describe('a provisioning step that fails', () => {
    it('marks the signup failed with its code, and the poll says so', async () => {
      keycloakAdminFake.failClientUpdate = true
      const created = await started()
      await provisioned()
      expect(
        await db.trialSignup.findUniqueOrThrow({
          where: { id: created.trialId },
          select: { status: true, failureCode: true },
        }),
      ).toEqual({ status: TrialStatus.failed, failureCode: 'IDENTITY_UNAVAILABLE' })
      await poll(created.trialId, created.statusToken).expect(200, {
        status: 'failed',
        url: created.url,
        expiresAt: created.expiresAt,
      })
    }, 60_000)

    it('stays failed when the boot sweep failed it during the last step, never ready (review MEDIUM 1)', async () => {
      keycloakAdminFake.beforeCall = async (operation) => {
        if (operation !== 'PUT /users/:id') return
        await db.trialSignup.updateMany({ data: { status: TrialStatus.failed, failureCode: 'INTERRUPTED' } })
      }
      const created = await started()
      await provisioned()
      expect(
        await db.trialSignup.findUniqueOrThrow({
          where: { id: created.trialId },
          select: { status: true, failureCode: true, readyAt: true },
        }),
      ).toEqual({ status: TrialStatus.failed, failureCode: 'INTERRUPTED', readyAt: null })
    }, 60_000)

    it('the boot sweep fails provisioning rows idle for five minutes, counted from the last write', async () => {
      const id = (await started()).trialId
      await provisioned()
      const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000)
      await otherClients(1, { status: TrialStatus.provisioning, createdAt: minutesAgo(7), updatedAt: minutesAgo(6) })
      await otherClients(1, { status: TrialStatus.provisioning, createdAt: minutesAgo(1), updatedAt: minutesAgo(1) })
      // Claimed late: started long ago, but its job wrote a minute ago.
      await otherClients(1, { status: TrialStatus.provisioning, createdAt: minutesAgo(10), updatedAt: minutesAgo(1) })
      expect(await app.get(TrialProvisioningRunner).sweep()).toBe(1)
      const rows = await db.trialSignup.findMany({
        where: { id: { not: id } },
        select: { status: true, failureCode: true },
        orderBy: { createdAt: 'asc' },
      })
      expect(rows).toEqual([
        { status: TrialStatus.provisioning, failureCode: null },
        { status: TrialStatus.failed, failureCode: 'INTERRUPTED' },
        { status: TrialStatus.provisioning, failureCode: null },
      ])
    }, 60_000)
  })

  describe('[GET] /trials/:trialId', () => {
    it('answers 404 without a token, with a wrong one, with another trial’s, and for an id that is no uuid', async () => {
      const [mine, theirs] = [await started(), await started()]
      await provisioned()
      const notFound = { statusCode: 404, code: 'NOT_FOUND', message: 'No trial matches this id and token.' }
      await poll(mine.trialId).expect(404, notFound)
      await poll(mine.trialId, 'garbage').expect(404, notFound)
      await poll(mine.trialId, theirs.statusToken).expect(404, notFound)
      await poll(randomUUID(), mine.statusToken).expect(404, notFound)
      await poll('not-a-uuid', mine.statusToken).expect(404, notFound)
      // S7: the token header is logged redacted, like every other secret header.
      const log = jest.spyOn(app.get(CustomLogger), 'log')
      await poll(mine.trialId, mine.statusToken).expect(200)
      const begun = log.mock.calls.map(([record]) => record as LogRecord).find((r) => r.code === 'REQUEST_START')
      expect(begun?.headers).toMatchObject({ [TRIAL_TOKEN_HEADER]: '[REDACTED]' })
      expect(JSON.stringify(log.mock.calls)).not.toContain(mine.statusToken)
      await api().get(`${TRIALS}/${mine.trialId}`).set(TRIAL_TOKEN_HEADER, mine.statusToken).expect(404)
    }, 60_000)
  })

  describe('[GET] /trials/config', () => {
    it('answers whether signups are open', async () => {
      await api().get(CONFIG).set('Host', platformHost).expect(200, { enabled: true })
    })
  })

  describe('CORS (trial design §2.1, §6 S13)', () => {
    it('answers a preflight from a site origin, with no credentials', async () => {
      const res = await api()
        .options(TRIALS)
        .set('Host', platformHost)
        .set('Origin', SITE_ORIGIN)
        .set('Access-Control-Request-Method', 'POST')
        .expect(204)
      expect(res.headers).toMatchObject({
        'access-control-allow-origin': SITE_ORIGIN,
        'access-control-allow-methods': 'POST, GET',
        'access-control-allow-headers': `content-type, ${TRIAL_TOKEN_HEADER}`,
        vary: 'Origin',
      })
      expect(res.headers['access-control-allow-credentials']).toBeUndefined()
      const poll = await api()
        .options(`${TRIALS}/${randomUUID()}`)
        .set('Host', platformHost)
        .set('Origin', SITE_ORIGIN)
        .expect(204)
      expect(poll.headers['access-control-allow-origin']).toBe(SITE_ORIGIN)
    })

    it('echoes a site origin on the request itself', async () => {
      const res = await api().get(CONFIG).set('Host', platformHost).set('Origin', SITE_ORIGIN).expect(200)
      expect(res.headers['access-control-allow-origin']).toBe(SITE_ORIGIN)
      expect(res.headers.vary).toContain('Origin')
    })

    it('gives another origin no allow header, and no other route any', async () => {
      const preflight = await api()
        .options(TRIALS)
        .set('Host', platformHost)
        .set('Origin', 'https://evil.example')
        .expect(204)
      expect(preflight.headers['access-control-allow-origin']).toBeUndefined()
      expect(preflight.headers['access-control-allow-methods']).toBeUndefined()
      const health = await api().get(HEALTH_PATH).set('Host', platformHost).set('Origin', SITE_ORIGIN).expect(200)
      expect(health.headers['access-control-allow-origin']).toBeUndefined()
      const platform = await api().get('/platform/me').set('Host', platformHost).set('Origin', SITE_ORIGIN)
      expect(platform.headers['access-control-allow-origin']).toBeUndefined()
    })
  })
})

describe('TrialsController with its limits', () => {
  it('answers the throttler 429 with Retry-After past RATE_LIMIT_TRIAL_PER_MINUTE, apart from the poll', async () => {
    const UNLIMITED = 100_000
    const app = await createTestApp({
      rateLimits: {
        clientPerMinute: UNLIMITED,
        centrePerMinute: UNLIMITED,
        missPerMinute: UNLIMITED,
        platformPerMinute: UNLIMITED,
        trialPerMinute: 1,
      },
    })
    try {
      const server = app.getHttpServer()
      await request(server).post(TRIALS).set('Host', platformHost).send(BODY).expect(202)
      const limited = await request(server).post(TRIALS).set('Host', platformHost).send(BODY).expect(429)
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0)
      await request(server).get(CONFIG).set('Host', platformHost).expect(200)
      await app.get(TrialProvisioningRunner).idle()
    } finally {
      await app.close()
    }
  }, 60_000)

  it('answers 503 TRIAL_SIGNUP_CLOSED with the kill switch off, and the site hides the form', async () => {
    const app = await createTestApp({
      providers: [{ provide: AppConfigService, useValue: configWith({ TRIAL_SIGNUP_ENABLED: 'false' }) }],
    })
    try {
      const server = app.getHttpServer()
      await request(server)
        .post(TRIALS)
        .set('Host', platformHost)
        .send(BODY)
        .expect(503, { statusCode: 503, code: 'TRIAL_SIGNUP_CLOSED', message: 'Service unavailable.' })
      await request(server).get(CONFIG).set('Host', platformHost).expect(200, { enabled: false })
      expect(await ownerDb(app).trialSignup.count()).toBe(0)
    } finally {
      await app.close()
    }
  })
})
