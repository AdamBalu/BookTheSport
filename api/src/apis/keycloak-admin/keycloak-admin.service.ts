import { HttpService } from '@nestjs/axios'
import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common'
import { AxiosRequestConfig, AxiosResponse, isAxiosError } from 'axios'
import { firstValueFrom } from 'rxjs'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { AppConfigService } from '../../config/app-config.service'
import { CustomLogger } from '../../logging/logger.service'
import { SESSION_LOCK, SessionLock } from '../../prisma/session-lock'
import { webOriginOf } from '../../utils/web-origin.utils'
import {
  KeycloakClientRepresentation,
  KeycloakCredentialRepresentation,
  KeycloakRequiredActionEnum,
  KeycloakRoleRepresentation,
  KeycloakUser,
  KeycloakUserRepresentation,
  NewKeycloakUser,
  NewTrialKeycloakUser,
  StaffRoleOutcomeEnum,
} from './keycloak-admin.dto'
import { KeycloakAdminMapper } from './keycloak-admin.mapper'
import { KeycloakAdminAuthService } from './keycloak-admin-auth.service'

/** The one realm role the api ever grants (risk R3: the client could grant any, platform_admin included). */
const STAFF_ROLE = 'staff'
/** Its holders hold `staff` through it (a composite) and are never revoked (ADR-0035 draft). */
const PLATFORM_ADMIN_ROLE = 'platform_admin'
/** Writes of the web client per `ensureWebRedirectHosts`: a write by anything outside the lock can drop ours. */
const MAX_WEB_CLIENT_WRITES = 3
/** The session lock that serialises the web client's read-merge-write across replicas. */
const WEB_CLIENT_LOCK = 'keycloak-web-client-redirects'
const SECONDS_PER_HOUR = 3_600
const USER_NOT_FOUND = 'The user was not found in the identity provider.'
/** Plain number: axios statuses are numbers, not `HttpStatus` members. */
const CONFLICT: number = HttpStatus.CONFLICT
const NOT_FOUND: number = HttpStatus.NOT_FOUND
/** Keycloak's body for an unknown user id; an unknown realm or a misrouted prefix answers 404 with another body. */
const KEYCLOAK_USER_NOT_FOUND = 'User not found'

const isUserNotFoundBody = (data: unknown): boolean =>
  typeof data === 'object' && data !== null && 'error' in data && data.error === KEYCLOAK_USER_NOT_FOUND

interface CallOptions {
  /** A Keycloak 404 answers NotFoundException with this message instead of 503. */
  notFoundMessage?: string
  /** Statuses returned to the caller instead of answering 503. */
  accept?: number[]
}

/**
 * The Keycloak admin REST API, hand-written (blueprint c, ADR-0017 draft): a handful of calls do not justify
 * generating the whole admin API. Never called inside a tenant transaction (`@ManualTenantTransaction()`, ADR-0021
 * draft). A rejected token (401) is dropped and the call retried once with a fresh one; any other transport or
 * upstream failure answers 503 IDENTITY_UNAVAILABLE. The log carries the operation and status only, never the URL (it
 * can hold an e-mail) or the request (it holds the token).
 */
@Injectable()
export class KeycloakAdminService {
  /** Serialises the read-merge-write of the web client in this process (two creates must not drop each other's URIs). */
  private webClientWrite: Promise<void> = Promise.resolve()

  constructor(
    private readonly http: HttpService,
    private readonly auth: KeycloakAdminAuthService,
    private readonly mapper: KeycloakAdminMapper,
    private readonly config: AppConfigService,
    private readonly logger: CustomLogger,
    @Inject(SESSION_LOCK) private readonly sessionLock: SessionLock,
  ) {}

  /** Matched by `email` with `exact=true`, never by username (the realm's usernames are not always the e-mail). */
  async findUserByEmail(email: string): Promise<KeycloakUser | null> {
    const { data } = await this.call<KeycloakUserRepresentation[]>('findUserByEmail', {
      method: 'get',
      url: '/users',
      params: { email, exact: true },
    })
    const users = data.map((user) => this.mapper.mapKeycloakUserFromRepresentation(user))
    return users.find((user) => user.email === email) ?? null
  }

  /** The new user's id, read from the `Location` header; null when the e-mail is taken meanwhile (409). */
  async createUser(user: NewKeycloakUser): Promise<string | null> {
    const res = await this.call<unknown>(
      'createUser',
      { method: 'post', url: '/users', data: this.mapper.createKeycloakUserRepresentation(user) },
      { accept: [CONFLICT] },
    )
    if (res.status === CONFLICT) return null
    return this.createdUserId('createUser', res)
  }

  /**
   * Trial design §3.1: a disabled, verified account with a permanent password, no required action and no realm role
   * (`KeycloakAdminMapper.createTrialKeycloakUserRepresentation`). The new user's id; null when the e-mail is taken
   * (409). The password travels in the request body only, which is never logged.
   */
  async createTrialUser(user: NewTrialKeycloakUser): Promise<string | null> {
    const res = await this.call<unknown>(
      'createTrialUser',
      { method: 'post', url: '/users', data: this.mapper.createTrialKeycloakUserRepresentation(user) },
      { accept: [CONFLICT] },
    )
    if (res.status === CONFLICT) return null
    return this.createdUserId('createTrialUser', res)
  }

  /**
   * Trial design §1.3 step 7: lets a disabled user sign in. The representation is sent back as read with `enabled` set,
   * so the realm's user profile (names, locale) keeps every attribute; a `PUT` replaces the user.
   */
  async enableUser(userId: string): Promise<void> {
    const url = `/users/${encodeURIComponent(userId)}`
    const { data } = await this.call<Record<string, unknown>>(
      'enableUser',
      { method: 'get', url },
      { notFoundMessage: USER_NOT_FOUND },
    )
    if (data.enabled === true) return
    await this.call<unknown>('enableUser', { method: 'put', url, data: { ...data, enabled: true } })
  }

  /** The id of a user `POST /users` created, read from the `Location` header. */
  private createdUserId(operation: string, res: AxiosResponse<unknown>): string {
    const location: unknown = res.headers.location
    const id = typeof location === 'string' ? location.split('/').pop() : undefined
    if (!id) throw this.unavailable(operation, 'no Location header')
    return id
  }

  /** A user the admin API does not know answers 404. */
  async getUser(userId: string): Promise<KeycloakUser> {
    const { data } = await this.call<KeycloakUserRepresentation>(
      'getUser',
      { method: 'get', url: `/users/${encodeURIComponent(userId)}` },
      { notFoundMessage: USER_NOT_FOUND },
    )
    return this.mapper.mapKeycloakUserFromRepresentation(data)
  }

  /**
   * The user, or null only when Keycloak itself answers that it has no such user. Any other 404 (an unknown realm, an
   * ingress or prefix misconfiguration) answers 503: a caller may act on null, e.g. release the user's e-mail.
   */
  async findUser(userId: string): Promise<KeycloakUser | null> {
    const response = await this.call<KeycloakUserRepresentation>(
      'findUser',
      { method: 'get', url: `/users/${encodeURIComponent(userId)}` },
      { accept: [NOT_FOUND] },
    )
    if (response.status !== NOT_FOUND) return this.mapper.mapKeycloakUserFromRepresentation(response.data)
    if (isUserNotFoundBody(response.data)) return null
    throw this.unavailable('findUser', 'status 404 without the user-not-found body')
  }

  /** The user's credentials (`password`, `otp`, …) with their ids. */
  async getCredentials(userId: string): Promise<KeycloakCredentialRepresentation[]> {
    const { data } = await this.call<KeycloakCredentialRepresentation[]>('getCredentials', {
      method: 'get',
      url: `/users/${encodeURIComponent(userId)}/credentials`,
    })
    return data.map(({ id, type }) => ({ id, type }))
  }

  async deleteCredential(userId: string, credentialId: string): Promise<void> {
    await this.call<unknown>('deleteCredential', {
      method: 'delete',
      url: `/users/${encodeURIComponent(userId)}/credentials/${encodeURIComponent(credentialId)}`,
    })
  }

  /** Ends every session of the user, in Keycloak's own `POST /users/{id}/logout`. */
  async logoutUser(userId: string): Promise<void> {
    await this.call<unknown>('logoutUser', { method: 'post', url: `/users/${encodeURIComponent(userId)}/logout` })
  }

  /** Through effective roles: `platform_admin` may be held through a group or a composite as well as directly. */
  async isPlatformAdmin(userId: string): Promise<boolean> {
    const { data: effective } = await this.call<KeycloakRoleRepresentation[]>(
      'isPlatformAdmin',
      { method: 'get', url: `/users/${encodeURIComponent(userId)}/role-mappings/realm/composite` },
      { notFoundMessage: USER_NOT_FOUND },
    )
    return effective.some((role) => role.name === PLATFORM_ADMIN_ROLE)
  }

  /**
   * Whether the user holds `platform_admin` (through effective roles), or null only when Keycloak itself answers that it
   * has no such user. Any other 404 answers 503: a caller may go on to delete the user on anything but true.
   */
  async findPlatformAdmin(userId: string): Promise<boolean | null> {
    const response = await this.call<KeycloakRoleRepresentation[]>(
      'findPlatformAdmin',
      { method: 'get', url: `/users/${encodeURIComponent(userId)}/role-mappings/realm/composite` },
      { accept: [NOT_FOUND] },
    )
    if (response.status !== NOT_FOUND) return response.data.some((role) => role.name === PLATFORM_ADMIN_ROLE)
    if (isUserNotFoundBody(response.data)) return null
    throw this.unavailable('findPlatformAdmin', 'status 404 without the user-not-found body')
  }

  /** Done also when Keycloak itself has no such user, so a retry is safe. Any other 404 or failure answers 503. */
  deleteUser(userId: string): Promise<void> {
    return this.callForUser('deleteUser', { method: 'delete', url: `/users/${encodeURIComponent(userId)}` })
  }

  /**
   * `logoutUser` for a user that may already be gone (the trial purge, design §4.3): Keycloak's own "no such user" is
   * done, so a retry after a deletion is safe. Any other 404 or failure answers 503.
   */
  logoutUserIfPresent(userId: string): Promise<void> {
    return this.callForUser('logoutUserIfPresent', {
      method: 'post',
      url: `/users/${encodeURIComponent(userId)}/logout`,
    })
  }

  /**
   * Grants the realm role `staff` unless the user already holds it. The role representation comes from the user's
   * available roles: `GET /roles/staff` needs `view-realm`, which the service account does not have (T1 probe).
   */
  async grantStaffRole(userId: string): Promise<void> {
    const mappings = `/users/${encodeURIComponent(userId)}/role-mappings/realm`
    const { data: available } = await this.call<KeycloakRoleRepresentation[]>('grantStaffRole', {
      method: 'get',
      url: `${mappings}/available`,
    })
    const staff = available.find((role) => role.name === STAFF_ROLE)
    if (staff) {
      await this.call<unknown>('grantStaffRole', { method: 'post', url: mappings, data: [staff] })
      return
    }
    const { data: effective } = await this.call<KeycloakRoleRepresentation[]>('grantStaffRole', {
      method: 'get',
      url: `${mappings}/composite`,
    })
    if (!effective.some((role) => role.name === STAFF_ROLE)) {
      throw this.unavailable('grantStaffRole', 'the realm has no role staff')
    }
  }

  /**
   * Keycloak's `execute-actions-email`: the link signs in to the web client and returns to `redirectUri`, which
   * Keycloak checks against the client's registered redirect URIs. An empty action list still sends the e-mail.
   */
  async sendSetupEmail(userId: string, actions: KeycloakRequiredActionEnum[], redirectUri: string): Promise<void> {
    const { webClientId, invitationLifespanHours } = this.config.keycloakAdmin
    await this.call<unknown>('sendSetupEmail', {
      method: 'put',
      url: `/users/${encodeURIComponent(userId)}/execute-actions-email`,
      params: {
        client_id: webClientId,
        redirect_uri: redirectUri,
        lifespan: invitationLifespanHours * SECONDS_PER_HOUR,
      },
      data: actions,
    })
  }

  /**
   * ADR-0035 draft, the reconciler's grant: `staff` for an account with a keeping membership. Effective roles first,
   * so an account that holds it (directly, through `platform_admin` or a group) is left as it is. A user the admin API
   * does not know answers 404.
   */
  async ensureStaffRole(userId: string): Promise<StaffRoleOutcomeEnum> {
    const { data: effective } = await this.call<KeycloakRoleRepresentation[]>(
      'ensureStaffRole',
      { method: 'get', url: `/users/${encodeURIComponent(userId)}/role-mappings/realm/composite` },
      { notFoundMessage: USER_NOT_FOUND },
    )
    if (effective.some((role) => role.name === STAFF_ROLE)) return StaffRoleOutcomeEnum.HELD
    await this.grantStaffRole(userId)
    return StaffRoleOutcomeEnum.GRANTED
  }

  /**
   * ADR-0035 draft: removes the directly mapped realm role `staff`. Effective roles are read first, so a platform admin
   * (who holds `staff` through `platform_admin`) is never touched, whatever the realm's deny list says. A user the
   * admin API does not know answers 404.
   */
  async revokeStaffRole(userId: string): Promise<StaffRoleOutcomeEnum> {
    const operation = 'revokeStaffRole'
    const mappings = `/users/${encodeURIComponent(userId)}/role-mappings/realm`
    const notFound = { notFoundMessage: USER_NOT_FOUND }
    const { data: effective } = await this.call<KeycloakRoleRepresentation[]>(
      operation,
      { method: 'get', url: `${mappings}/composite` },
      notFound,
    )
    if (effective.some((role) => role.name === PLATFORM_ADMIN_ROLE)) return StaffRoleOutcomeEnum.PLATFORM_ADMIN
    if (!effective.some((role) => role.name === STAFF_ROLE)) return StaffRoleOutcomeEnum.NOT_HELD
    const { data: direct } = await this.call<KeycloakRoleRepresentation[]>(
      operation,
      { method: 'get', url: mappings },
      notFound,
    )
    const staff = direct.find((role) => role.name === STAFF_ROLE)
    if (!staff) return StaffRoleOutcomeEnum.INHERITED
    await this.call<unknown>(
      operation,
      { method: 'delete', url: mappings, data: [{ id: staff.id, name: staff.name }] },
      notFound,
    )
    return StaffRoleOutcomeEnum.REVOKED
  }

  /**
   * Design §4 (ADR-0032 draft): adds `<origin>/*` of every host to the web client's redirect and post-logout redirect
   * URIs (`webOrigins` stays `+`), written only when a URI is missing; it never removes one, so a retry is always safe.
   * The read-merge-write runs under an in-process mutex and a session-level advisory lock (no transaction), so no
   * replica of the api overwrites another's URIs. A write from outside the lock (an admin in the console) can still
   * land in between: every write is followed by a fresh read that confirms the URIs, merged and written again when
   * one is gone, at most three writes, then 503.
   */
  ensureWebRedirectHosts(hosts: string[]): Promise<void> {
    return this.writeWebClient('ensureWebRedirectHosts', hosts, (client, uris) =>
      this.mapper.mergeWebClientRedirectUris(client, uris),
    )
  }

  /**
   * Trial design §4.3, S12: the sibling of `ensureWebRedirectHosts` for a purged trial, so the web client's lists do not
   * grow forever. Removes `<origin>/*` of every host from the redirect and post-logout redirect URIs, under the same
   * mutex, session lock and confirming re-read; a host already gone is done, so a retry is always safe.
   */
  removeWebRedirectHosts(hosts: string[]): Promise<void> {
    return this.writeWebClient('removeWebRedirectHosts', hosts, (client, uris) =>
      this.mapper.withoutWebClientRedirectUris(client, uris),
    )
  }

  /** The web client's read-merge-write: `change` answers the client to write, or null when it already holds. */
  private writeWebClient(
    operation: string,
    hosts: string[],
    change: (client: KeycloakClientRepresentation, uris: string[]) => KeycloakClientRepresentation | null,
  ): Promise<void> {
    const uris = hosts.map((host) => `${webOriginOf(this.config.publicWeb, host)}/*`)
    const write = this.webClientWrite.then(() =>
      this.sessionLock.run(WEB_CLIENT_LOCK, () => this.changeWebClient(operation, uris, change)),
    )
    this.webClientWrite = write.catch(() => undefined)
    return write
  }

  private async changeWebClient(
    operation: string,
    uris: string[],
    change: (client: KeycloakClientRepresentation, uris: string[]) => KeycloakClientRepresentation | null,
  ): Promise<void> {
    const { webClientId } = this.config.keycloakAdmin
    const { data: clients } = await this.call<KeycloakClientRepresentation[]>(operation, {
      method: 'get',
      url: '/clients',
      params: { clientId: webClientId },
    })
    const listed = clients.find((client) => client.clientId === webClientId)
    if (!listed) throw this.unavailable(operation, 'the realm has no web client')
    const url = `/clients/${encodeURIComponent(listed.id)}`
    for (let writes = 0; ; writes++) {
      const { data: client } = await this.call<KeycloakClientRepresentation>(operation, { method: 'get', url })
      const merged = change(client, uris)
      if (!merged) return
      if (writes === MAX_WEB_CLIENT_WRITES) throw this.unavailable(operation, 'redirect URIs lost to concurrent writes')
      await this.call<unknown>(operation, { method: 'put', url, data: merged })
    }
  }

  private async call<T>(
    operation: string,
    request: AxiosRequestConfig,
    options: CallOptions = {},
  ): Promise<AxiosResponse<T>> {
    for (let attempt = 1; ; attempt++) {
      const token = await this.auth.getAccessToken().catch(() => {
        throw this.unavailable(operation, 'no service-account token')
      })
      try {
        return await firstValueFrom(
          this.http.request<T>({
            ...request,
            headers: { Authorization: `Bearer ${token}` },
            // A deadline for the whole call: axios's `timeout` (HttpModule) bounds an idle socket only.
            signal: AbortSignal.timeout(this.config.http.timeout),
          }),
        )
      } catch (err: unknown) {
        const response = isAxiosError<T>(err) ? err.response : undefined
        const status = response?.status
        if (status === HttpStatus.UNAUTHORIZED && attempt === 1) {
          this.auth.invalidate()
          continue
        }
        if (response && options.accept?.some((accepted) => accepted === status)) return response
        if (options.notFoundMessage && status === HttpStatus.NOT_FOUND) {
          throw new NotFoundException(options.notFoundMessage)
        }
        throw this.unavailable(operation, status === undefined ? 'no response' : `status ${String(status)}`)
      }
    }
  }

  /** A call on one user where Keycloak's own "no such user" counts as done. Any other 404 answers 503. */
  private async callForUser(operation: string, request: AxiosRequestConfig): Promise<void> {
    const response = await this.call<unknown>(operation, request, { accept: [NOT_FOUND] })
    if (response.status === NOT_FOUND && !isUserNotFoundBody(response.data)) {
      throw this.unavailable(operation, 'status 404 without the user-not-found body')
    }
  }

  private unavailable(operation: string, reason: string): AppException {
    this.logger.warn({ message: 'Keycloak admin call failed', code: 'KEYCLOAK_ADMIN_FAILED', operation, reason })
    // ADR-0014: a 503 keeps a generic message; only the code is specific.
    return new AppException(HttpStatus.SERVICE_UNAVAILABLE, ErrorCodeEnum.IDENTITY_UNAVAILABLE, 'Service unavailable.')
  }
}
