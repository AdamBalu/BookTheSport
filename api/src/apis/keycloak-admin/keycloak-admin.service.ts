import { HttpService } from '@nestjs/axios'
import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common'
import { AxiosRequestConfig, AxiosResponse, isAxiosError } from 'axios'
import { firstValueFrom } from 'rxjs'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { AppConfigService } from '../../config/app-config.service'
import { CustomLogger } from '../../logging/logger.service'
import {
  KeycloakCredentialRepresentation,
  KeycloakRequiredActionEnum,
  KeycloakRoleRepresentation,
  KeycloakUser,
  KeycloakUserRepresentation,
  NewKeycloakUser,
} from './keycloak-admin.dto'
import { KeycloakAdminMapper } from './keycloak-admin.mapper'
import { KeycloakAdminAuthService } from './keycloak-admin-auth.service'

/** The one realm role the api ever grants (risk R3: the client could grant any, platform_admin included). */
const STAFF_ROLE = 'staff'
const SECONDS_PER_HOUR = 3_600
/** Plain number: axios statuses are numbers, not `HttpStatus` members. */
const CONFLICT: number = HttpStatus.CONFLICT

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
  constructor(
    private readonly http: HttpService,
    private readonly auth: KeycloakAdminAuthService,
    private readonly mapper: KeycloakAdminMapper,
    private readonly config: AppConfigService,
    private readonly logger: CustomLogger,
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
    const location: unknown = res.headers.location
    const id = typeof location === 'string' ? location.split('/').pop() : undefined
    if (!id) throw this.unavailable('createUser', 'no Location header')
    return id
  }

  /** A user the admin API does not know answers 404. */
  async getUser(userId: string): Promise<KeycloakUser> {
    const { data } = await this.call<KeycloakUserRepresentation>(
      'getUser',
      { method: 'get', url: `/users/${encodeURIComponent(userId)}` },
      { notFoundMessage: 'The user was not found in the identity provider.' },
    )
    return this.mapper.mapKeycloakUserFromRepresentation(data)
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
        return await firstValueFrom(this.http.request<T>({ ...request, headers: { Authorization: `Bearer ${token}` } }))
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

  private unavailable(operation: string, reason: string): AppException {
    this.logger.warn({ message: 'Keycloak admin call failed', code: 'KEYCLOAK_ADMIN_FAILED', operation, reason })
    // ADR-0014: a 503 keeps a generic message; only the code is specific.
    return new AppException(HttpStatus.SERVICE_UNAVAILABLE, ErrorCodeEnum.IDENTITY_UNAVAILABLE, 'Service unavailable.')
  }
}
