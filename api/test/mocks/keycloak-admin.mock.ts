import { HttpStatus } from '@nestjs/common'
import { http, HttpResponse, PathParams } from 'msw'
import { randomUUID } from 'node:crypto'

import { TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'

// Literal test/config/.env.test values: a changed client config must fail these handlers, not pass silently.
const BASE = 'http://localhost/kc'
const REALM = 'bookthesport-test'
const TOKEN_URL = `${BASE}/realms/${REALM}/protocol/openid-connect/token`
const ADMIN = `${BASE}/admin/realms/${REALM}`
const CLIENT_ID = 'test-api-admin'
const CLIENT_SECRET = 'test-api-admin-secret'
const ACCESS_TOKEN = 'keycloak-admin-access-token'

const STAFF_ROLE = { id: 'role-staff', name: 'staff' }
const PLATFORM_ADMIN_ROLE = { id: 'role-platform-admin', name: 'platform_admin' }
const REALM_ROLES = [STAFF_ROLE, PLATFORM_ADMIN_ROLE]

interface FakeUser {
  id: string
  username: string
  email: string
  emailVerified: boolean
  firstName?: string
  lastName?: string
  enabled: boolean
  credentials: string[]
  realmRoles: string[]
}

/** One admin API call as the api made it; `txActive` is what `txProbe` answered while the handler ran. */
interface KeycloakAdminCall {
  operation: string
  txActive: boolean | null
}

interface SetupEmail {
  userId: string
  actions: string[]
  clientId: string | null
  redirectUri: string | null
  lifespan: string | null
}

/**
 * A stateful in-memory Keycloak admin API. Seeded with the realm test users (design §4); `reset()` restores that
 * state, the switches inject failures, `txProbe` lets a spec record whether a database transaction was open.
 */
class KeycloakAdminFake {
  users = new Map<string, FakeUser>()
  calls: KeycloakAdminCall[] = []
  setupEmails: SetupEmail[] = []
  tokenRequests = 0
  /** Every endpoint, the token endpoint included, answers 503. */
  down = false
  /** Only `execute-actions-email` answers 500. */
  failSetupEmail = false
  txProbe: (() => boolean) | null = null

  constructor() {
    this.reset()
  }

  reset(): void {
    this.users.clear()
    this.calls = []
    this.setupEmails = []
    this.tokenRequests = 0
    this.down = false
    this.failSetupEmail = false
    this.txProbe = null
    for (const [username, { subject, email }] of Object.entries(TEST_IDENTITIES) as [
      TestUsername,
      { subject: string; email: string },
    ][]) {
      const staff = !['test-customer', 'test-claimer'].includes(username)
      const configured = staff && username !== 'test-invited-reception'
      this.users.set(subject, {
        id: subject,
        username,
        email,
        emailVerified: true,
        firstName: 'Test',
        lastName: username,
        enabled: true,
        credentials: configured ? ['password', 'otp'] : staff ? [] : ['password'],
        realmRoles: username === 'test-platform-admin' ? ['platform_admin'] : staff ? ['staff'] : [],
      })
    }
  }

  /** A user who registered but never verified the e-mail (T1: the invite must also force UPDATE_PASSWORD). */
  addUser(user: Partial<FakeUser> & { email: string }): FakeUser {
    const created: FakeUser = {
      id: randomUUID(),
      username: user.email,
      emailVerified: false,
      enabled: true,
      credentials: ['password'],
      realmRoles: [],
      ...user,
    }
    this.users.set(created.id, created)
    return created
  }

  findByEmail(email: string): FakeUser | undefined {
    return [...this.users.values()].find((user) => user.email === email.toLowerCase())
  }

  record(operation: string): void {
    let txActive: boolean | null = null
    try {
      txActive = this.txProbe ? this.txProbe() : null
    } catch {
      // No CLS context reached the handler: the probe cannot tell, and the spec's control case fails.
    }
    this.calls.push({ operation, txActive })
  }

  /** Effective roles: platform_admin is a composite of staff (T1). */
  effectiveRoles(user: FakeUser): string[] {
    return user.realmRoles.includes('platform_admin') ? [...new Set([...user.realmRoles, 'staff'])] : user.realmRoles
  }
}

export const keycloakAdminFake = new KeycloakAdminFake()

const representation = (user: FakeUser) => {
  const { credentials: _credentials, realmRoles: _realmRoles, ...rest } = user
  return rest
}

const unavailable = () => new HttpResponse(null, { status: HttpStatus.SERVICE_UNAVAILABLE })

/** Wraps an admin handler: 503 when down, 401 without the service-account token (outbound auth asserted). */
function admin(
  operation: string,
  handler: (request: Request, userId: string | undefined) => Response | Promise<Response>,
) {
  return ({ request, params }: { request: Request; params: PathParams }) => {
    keycloakAdminFake.record(operation)
    if (keycloakAdminFake.down) return unavailable()
    if (request.headers.get('Authorization') !== `Bearer ${ACCESS_TOKEN}`) {
      return new HttpResponse(null, { status: HttpStatus.UNAUTHORIZED })
    }
    return handler(request, typeof params.id === 'string' ? params.id : undefined)
  }
}

function userOr404(id: string | undefined, fn: (user: FakeUser) => Response | Promise<Response>) {
  const user = id ? keycloakAdminFake.users.get(id) : undefined
  return user ? fn(user) : HttpResponse.json({ error: 'User not found' }, { status: HttpStatus.NOT_FOUND })
}

export const keycloakAdminHandlers = [
  http.post(TOKEN_URL, async ({ request }) => {
    keycloakAdminFake.tokenRequests += 1
    if (keycloakAdminFake.down) return unavailable()
    const body = new URLSearchParams(await request.text())
    const valid =
      request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded') === true &&
      body.get('grant_type') === 'client_credentials' &&
      body.get('client_id') === CLIENT_ID &&
      body.get('client_secret') === CLIENT_SECRET
    if (!valid) return HttpResponse.json({ error: 'unauthorized_client' }, { status: HttpStatus.UNAUTHORIZED })
    return HttpResponse.json({ access_token: ACCESS_TOKEN, expires_in: 300, token_type: 'Bearer', scope: 'profile' })
  }),

  http.get(
    `${ADMIN}/users`,
    admin('findUserByEmail', (request) => {
      const url = new URL(request.url)
      const email = url.searchParams.get('email') ?? ''
      // The api must ask for an exact match: a substring search could return someone else.
      if (url.searchParams.get('exact') !== 'true') return HttpResponse.json([], { status: HttpStatus.BAD_REQUEST })
      const user = keycloakAdminFake.findByEmail(email)
      return HttpResponse.json(user ? [representation(user)] : [])
    }),
  ),

  http.post(
    `${ADMIN}/users`,
    admin('createUser', async (request) => {
      const body = (await request.json()) as Partial<FakeUser> & { email: string }
      if (keycloakAdminFake.findByEmail(body.email)) {
        return HttpResponse.json({ errorMessage: 'User exists with same email' }, { status: HttpStatus.CONFLICT })
      }
      const user = keycloakAdminFake.addUser({ ...body, email: body.email.toLowerCase(), credentials: [] })
      return new HttpResponse(null, { status: HttpStatus.CREATED, headers: { Location: `${ADMIN}/users/${user.id}` } })
    }),
  ),

  http.get(
    `${ADMIN}/users/:id`,
    admin('getUser', (_request, id) => userOr404(id, (user) => HttpResponse.json(representation(user)))),
  ),

  http.get(
    `${ADMIN}/users/:id/credentials`,
    admin('getCredentialTypes', (_request, id) =>
      userOr404(id, (user) => HttpResponse.json(user.credentials.map((type) => ({ id: `${type}-1`, type })))),
    ),
  ),

  http.get(
    `${ADMIN}/users/:id/role-mappings/realm/available`,
    admin('grantStaffRole', (_request, id) =>
      userOr404(id, (user) =>
        HttpResponse.json(REALM_ROLES.filter((role) => !keycloakAdminFake.effectiveRoles(user).includes(role.name))),
      ),
    ),
  ),

  http.get(
    `${ADMIN}/users/:id/role-mappings/realm/composite`,
    admin('grantStaffRole', (_request, id) =>
      userOr404(id, (user) =>
        HttpResponse.json(REALM_ROLES.filter((role) => keycloakAdminFake.effectiveRoles(user).includes(role.name))),
      ),
    ),
  ),

  http.post(
    `${ADMIN}/users/:id/role-mappings/realm`,
    admin('grantStaffRole', (request, id) =>
      userOr404(id, async (user) => {
        const roles = (await request.json()) as { id: string; name: string }[]
        if (!roles.every((role) => REALM_ROLES.some((known) => known.id === role.id && known.name === role.name))) {
          return new HttpResponse(null, { status: HttpStatus.NOT_FOUND })
        }
        user.realmRoles = [...new Set([...user.realmRoles, ...roles.map((role) => role.name)])]
        return new HttpResponse(null, { status: HttpStatus.NO_CONTENT })
      }),
    ),
  ),

  http.put(
    `${ADMIN}/users/:id/execute-actions-email`,
    admin('sendSetupEmail', (request, id) =>
      userOr404(id, async (user) => {
        if (keycloakAdminFake.failSetupEmail)
          return new HttpResponse(null, { status: HttpStatus.INTERNAL_SERVER_ERROR })
        const url = new URL(request.url)
        keycloakAdminFake.setupEmails.push({
          userId: user.id,
          actions: (await request.json()) as string[],
          clientId: url.searchParams.get('client_id'),
          redirectUri: url.searchParams.get('redirect_uri'),
          lifespan: url.searchParams.get('lifespan'),
        })
        return new HttpResponse(null, { status: HttpStatus.NO_CONTENT })
      }),
    ),
  ),
]
