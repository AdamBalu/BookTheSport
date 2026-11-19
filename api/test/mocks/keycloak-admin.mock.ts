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
const WEB_CLIENT_ID = 'test-web'

/** The realm's clients the api may see: the web client it writes, and one it must never write (design §12). */
const WEB_CLIENT_UUID = 'client-uuid-web'
const MOBILE_CLIENT_UUID = 'client-uuid-mobile'
const POST_LOGOUT = 'post.logout.redirect.uris'
export const WEB_AUDIENCE_MAPPER = {
  id: 'mapper-uuid-audience',
  name: 'audience',
  protocol: 'openid-connect',
  protocolMapper: 'oidc-audience-mapper',
  config: { 'included.custom.audience': 'test-audience', 'access.token.claim': 'true' },
}
const initialClients = (): Record<string, FakeClient> => ({
  [WEB_CLIENT_UUID]: {
    id: WEB_CLIENT_UUID,
    clientId: WEB_CLIENT_ID,
    publicClient: true,
    redirectUris: ['http://jih.bookthesport.test/*', 'http://sever.bookthesport.test/*'],
    webOrigins: ['+'],
    attributes: {
      [POST_LOGOUT]: 'http://jih.bookthesport.test/*##http://sever.bookthesport.test/*',
      'pkce.code.challenge.method': 'S256',
    },
    // Nested fields a PUT must send back as read (T3a review): a lossy round trip would drop the audience mapper.
    protocolMappers: [WEB_AUDIENCE_MAPPER],
    defaultClientScopes: ['web-origins', 'profile', 'roles', 'email'],
  },
  [MOBILE_CLIENT_UUID]: {
    id: MOBILE_CLIENT_UUID,
    clientId: 'test-mobile',
    publicClient: true,
    redirectUris: ['bookthesport://*'],
    webOrigins: [],
    attributes: {},
    protocolMappers: [],
    defaultClientScopes: [],
  },
})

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
  /** Directly mapped realm roles. */
  realmRoles: string[]
  /** Realm roles held through a group or a composite: effective, but not in the direct mappings. */
  inheritedRoles?: string[]
}

interface FakeClient {
  id: string
  clientId: string
  publicClient: boolean
  redirectUris: string[]
  webOrigins: string[]
  attributes: Record<string, string>
  protocolMappers: (typeof WEB_AUDIENCE_MAPPER)[]
  defaultClientScopes: string[]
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
  /** Every admin call answers 404 with Keycloak's unknown-realm body (a realm or prefix misconfiguration). */
  realmMissing = false
  /** Only `execute-actions-email` answers 500. */
  failSetupEmail = false
  /** Only `POST /users/{id}/logout` answers 500. */
  failLogout = false
  /** Only `DELETE /users/{id}` answers 500, and the user stays. */
  failUserDelete = false
  /** `DELETE /users/{id}` deletes the user, then answers 500: the answer was lost. */
  loseUserDeleteAnswer = false
  /** The users whose sessions the api ended, in order. */
  loggedOutUsers: string[] = []
  /** The next `createUser` finds the e-mail taken by a concurrent creation: the user appears, the answer is 409. */
  raceCreate = false
  deletedCredentials: string[] = []
  /** Bumped by `revokeTokens()`: tokens of an earlier generation answer 401. */
  tokenGeneration = 1
  txProbe: (() => boolean) | null = null
  /** Awaited at the start of every admin call (after it is recorded): lets a spec interleave work with the api's. */
  beforeCall: ((operation: string, userId: string | undefined) => Promise<void>) | null = null
  /** Awaited after the call took effect, before it answers. */
  afterCall: ((operation: string, userId: string | undefined) => Promise<void>) | null = null
  clients: Record<string, FakeClient> = initialClients()
  /** Every `PUT /clients/{id}` the api made, with the body as sent. */
  clientWrites: { id: string; body: FakeClient }[] = []
  /** Only `PUT /clients/{id}` answers 500. */
  failClientUpdate = false
  /**
   * The next N `PUT /clients/{id}` are lost to another replica: each answers 204, then the other replica's write (from
   * its own earlier read, plus its own URI) lands on top of it.
   */
  lostClientWrites = 0
  /** Every realm-role mapping the api removed, as `<userId>:<role>`. */
  revokedRoles: string[] = []
  /** Every `POST /users` body as sent (a trial account's representation, its credentials included). */
  createdUsers: Record<string, unknown>[] = []
  /** Every `PUT /users/{id}` body as sent. */
  updatedUsers: Record<string, unknown>[] = []

  constructor() {
    this.reset()
  }

  reset(): void {
    this.users.clear()
    this.calls = []
    this.setupEmails = []
    this.tokenRequests = 0
    this.down = false
    this.realmMissing = false
    this.failSetupEmail = false
    this.failLogout = false
    this.failUserDelete = false
    this.loseUserDeleteAnswer = false
    this.loggedOutUsers = []
    this.raceCreate = false
    this.deletedCredentials = []
    this.txProbe = null
    this.beforeCall = null
    this.afterCall = null
    this.clients = initialClients()
    this.clientWrites = []
    this.failClientUpdate = false
    this.lostClientWrites = 0
    this.revokedRoles = []
    this.createdUsers = []
    this.updatedUsers = []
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

  /** By default a user who registered (password) but never verified the e-mail. */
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

  get accessToken(): string {
    return `keycloak-admin-access-token-${String(this.tokenGeneration)}`
  }

  /** Every issued token stops working (e.g. revoked, or the realm keys rotated). */
  revokeTokens(): void {
    this.tokenGeneration += 1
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

  /**
   * Keycloak checks the link target against the web client's registered redirect URIs (PUBLIC_WEB_SCHEME /
   * PUBLIC_WEB_PORT in .env.test); a trailing `*` is a prefix wildcard.
   */
  isWebRedirect(uri: string): boolean {
    return (this.clients[WEB_CLIENT_UUID]?.redirectUris ?? []).some((pattern) =>
      pattern.endsWith('*') ? uri.startsWith(pattern.slice(0, -1)) : uri === pattern,
    )
  }

  /** Effective roles: platform_admin is a composite of staff (T1). */
  effectiveRoles(user: FakeUser): string[] {
    const roles = [...user.realmRoles, ...(user.inheritedRoles ?? [])]
    return roles.includes('platform_admin') ? [...new Set([...roles, 'staff'])] : [...new Set(roles)]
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
  return async ({ request, params }: { request: Request; params: PathParams }) => {
    keycloakAdminFake.record(operation)
    const userId = typeof params.id === 'string' ? params.id : undefined
    if (keycloakAdminFake.beforeCall) await keycloakAdminFake.beforeCall(operation, userId)
    if (keycloakAdminFake.down) return unavailable()
    if (keycloakAdminFake.realmMissing) {
      return HttpResponse.json({ error: 'Realm not found.' }, { status: HttpStatus.NOT_FOUND })
    }
    if (request.headers.get('Authorization') !== `Bearer ${keycloakAdminFake.accessToken}`) {
      return new HttpResponse(null, { status: HttpStatus.UNAUTHORIZED })
    }
    const response = await handler(request, userId)
    if (keycloakAdminFake.afterCall) await keycloakAdminFake.afterCall(operation, userId)
    return response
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
    return HttpResponse.json({
      access_token: keycloakAdminFake.accessToken,
      expires_in: 300,
      token_type: 'Bearer',
      scope: 'profile',
    })
  }),

  http.get(
    `${ADMIN}/users`,
    admin('GET /users', (request) => {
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
    admin('POST /users', async (request) => {
      const sent = (await request.json()) as Record<string, unknown> & { email: string }
      keycloakAdminFake.createdUsers.push(sent)
      // A created password credential is kept by its type, as the fake keeps every credential.
      const { credentials: sentCredentials, ...body } = sent as typeof sent & { credentials?: { type: string }[] }
      if (keycloakAdminFake.raceCreate) {
        keycloakAdminFake.raceCreate = false
        keycloakAdminFake.addUser({ email: body.email.toLowerCase(), emailVerified: true, firstName: 'Raced' })
      }
      if (keycloakAdminFake.findByEmail(body.email)) {
        return HttpResponse.json({ errorMessage: 'User exists with same email' }, { status: HttpStatus.CONFLICT })
      }
      const credentials = (sentCredentials ?? []).map((credential) => credential.type)
      const user = keycloakAdminFake.addUser({ ...body, email: body.email.toLowerCase(), credentials })
      return new HttpResponse(null, { status: HttpStatus.CREATED, headers: { Location: `${ADMIN}/users/${user.id}` } })
    }),
  ),

  http.get(
    `${ADMIN}/users/:id`,
    admin('GET /users/:id', (_request, id) => userOr404(id, (user) => HttpResponse.json(representation(user)))),
  ),

  http.put(
    `${ADMIN}/users/:id`,
    admin('PUT /users/:id', (request, id) =>
      userOr404(id, async (user) => {
        const body = (await request.json()) as Record<string, unknown>
        keycloakAdminFake.updatedUsers.push(body)
        // Keycloak replaces the user: a PUT that drops the names the realm's profile requires is refused.
        if (typeof body.firstName !== 'string' || typeof body.lastName !== 'string' || body.email !== user.email) {
          return HttpResponse.json(
            { errorMessage: 'error-user-attribute-required' },
            { status: HttpStatus.BAD_REQUEST },
          )
        }
        if (typeof body.enabled === 'boolean') user.enabled = body.enabled
        return new HttpResponse(null, { status: HttpStatus.NO_CONTENT })
      }),
    ),
  ),

  http.delete(
    `${ADMIN}/users/:id`,
    admin('DELETE /users/:id', (_request, id) =>
      userOr404(id, (user) => {
        if (keycloakAdminFake.failUserDelete)
          return new HttpResponse(null, { status: HttpStatus.INTERNAL_SERVER_ERROR })
        keycloakAdminFake.users.delete(user.id)
        if (keycloakAdminFake.loseUserDeleteAnswer) {
          keycloakAdminFake.loseUserDeleteAnswer = false
          return new HttpResponse(null, { status: HttpStatus.INTERNAL_SERVER_ERROR })
        }
        return new HttpResponse(null, { status: HttpStatus.NO_CONTENT })
      }),
    ),
  ),

  http.get(
    `${ADMIN}/users/:id/credentials`,
    admin('GET /users/:id/credentials', (_request, id) =>
      userOr404(id, (user) =>
        HttpResponse.json(user.credentials.map((type) => ({ id: `${type}-${user.id}`, type, userLabel: 'x' }))),
      ),
    ),
  ),

  http.delete(
    `${ADMIN}/users/:id/credentials/:credentialId`,
    admin('DELETE /users/:id/credentials/:credentialId', (request, id) =>
      userOr404(id, (user) => {
        const credentialId = new URL(request.url).pathname.split('/').pop() ?? ''
        const type = user.credentials.find((candidate) => `${candidate}-${user.id}` === credentialId)
        if (!type) return new HttpResponse(null, { status: HttpStatus.NOT_FOUND })
        user.credentials = user.credentials.filter((candidate) => candidate !== type)
        keycloakAdminFake.deletedCredentials.push(type)
        return new HttpResponse(null, { status: HttpStatus.NO_CONTENT })
      }),
    ),
  ),

  http.post(
    `${ADMIN}/users/:id/logout`,
    admin('POST /users/:id/logout', (_request, id) =>
      userOr404(id, (user) => {
        if (keycloakAdminFake.failLogout) return new HttpResponse(null, { status: HttpStatus.INTERNAL_SERVER_ERROR })
        keycloakAdminFake.loggedOutUsers.push(user.id)
        return new HttpResponse(null, { status: HttpStatus.NO_CONTENT })
      }),
    ),
  ),

  http.get(
    `${ADMIN}/users/:id/role-mappings/realm/available`,
    admin('GET /users/:id/role-mappings/realm/available', (_request, id) =>
      userOr404(id, (user) =>
        HttpResponse.json(REALM_ROLES.filter((role) => !keycloakAdminFake.effectiveRoles(user).includes(role.name))),
      ),
    ),
  ),

  http.get(
    `${ADMIN}/users/:id/role-mappings/realm/composite`,
    admin('GET /users/:id/role-mappings/realm/composite', (_request, id) =>
      userOr404(id, (user) =>
        HttpResponse.json(REALM_ROLES.filter((role) => keycloakAdminFake.effectiveRoles(user).includes(role.name))),
      ),
    ),
  ),

  http.post(
    `${ADMIN}/users/:id/role-mappings/realm`,
    admin('POST /users/:id/role-mappings/realm', (request, id) =>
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

  http.get(
    `${ADMIN}/users/:id/role-mappings/realm`,
    admin('GET /users/:id/role-mappings/realm', (_request, id) =>
      userOr404(id, (user) => HttpResponse.json(REALM_ROLES.filter((role) => user.realmRoles.includes(role.name)))),
    ),
  ),

  http.delete(
    `${ADMIN}/users/:id/role-mappings/realm`,
    admin('DELETE /users/:id/role-mappings/realm', (request, id) =>
      userOr404(id, async (user) => {
        // The realm's deny list (design §4): the api account can never change a platform admin's roles.
        if (user.realmRoles.includes('platform_admin')) return new HttpResponse(null, { status: HttpStatus.FORBIDDEN })
        const roles = (await request.json()) as { id: string; name: string }[]
        if (!roles.every((role) => REALM_ROLES.some((known) => known.id === role.id && known.name === role.name))) {
          return new HttpResponse(null, { status: HttpStatus.NOT_FOUND })
        }
        const names = roles.map((role) => role.name)
        user.realmRoles = user.realmRoles.filter((name) => !names.includes(name))
        keycloakAdminFake.revokedRoles.push(...names.map((name) => `${user.id}:${name}`))
        return new HttpResponse(null, { status: HttpStatus.NO_CONTENT })
      }),
    ),
  ),

  http.put(
    `${ADMIN}/users/:id/execute-actions-email`,
    admin('PUT /users/:id/execute-actions-email', (request, id) =>
      userOr404(id, async (user) => {
        if (keycloakAdminFake.failSetupEmail)
          return new HttpResponse(null, { status: HttpStatus.INTERNAL_SERVER_ERROR })
        const url = new URL(request.url)
        // Keycloak checks the link target against the client's registered redirect URIs.
        if (
          url.searchParams.get('client_id') !== WEB_CLIENT_ID ||
          !keycloakAdminFake.isWebRedirect(url.searchParams.get('redirect_uri') ?? '')
        ) {
          return HttpResponse.json({ errorMessage: 'Invalid redirect uri.' }, { status: HttpStatus.BAD_REQUEST })
        }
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

  http.get(
    `${ADMIN}/clients`,
    admin('GET /clients', (request) => {
      const clientId = new URL(request.url).searchParams.get('clientId')
      return HttpResponse.json(
        Object.values(keycloakAdminFake.clients).filter((client) => client.clientId === clientId),
      )
    }),
  ),

  http.get(
    `${ADMIN}/clients/:id`,
    admin('GET /clients/:id', (_request, id) => {
      const client = id ? keycloakAdminFake.clients[id] : undefined
      return client ? HttpResponse.json(client) : new HttpResponse(null, { status: HttpStatus.NOT_FOUND })
    }),
  ),

  http.put(
    `${ADMIN}/clients/:id`,
    admin('PUT /clients/:id', async (request, id) => {
      if (keycloakAdminFake.failClientUpdate)
        return new HttpResponse(null, { status: HttpStatus.INTERNAL_SERVER_ERROR })
      if (!id || !keycloakAdminFake.clients[id]) return new HttpResponse(null, { status: HttpStatus.NOT_FOUND })
      const body = (await request.json()) as FakeClient
      keycloakAdminFake.clientWrites.push({ id, body })
      const before = keycloakAdminFake.clients[id]
      if (keycloakAdminFake.lostClientWrites > 0) {
        keycloakAdminFake.lostClientWrites -= 1
        const other = `http://replica-${String(keycloakAdminFake.clientWrites.length)}.bookthesport.test/*`
        keycloakAdminFake.clients[id] = {
          ...before,
          redirectUris: [...before.redirectUris, other],
          attributes: { ...before.attributes, [POST_LOGOUT]: [before.attributes[POST_LOGOUT], other].join('##') },
        }
        return new HttpResponse(null, { status: HttpStatus.NO_CONTENT })
      }
      keycloakAdminFake.clients[id] = body
      return new HttpResponse(null, { status: HttpStatus.NO_CONTENT })
    }),
  ),
]
