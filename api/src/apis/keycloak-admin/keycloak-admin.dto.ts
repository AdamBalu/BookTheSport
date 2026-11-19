/** The fields the api reads of Keycloak's `UserRepresentation` (admin REST API). */
export interface KeycloakUserRepresentation {
  id: string
  username?: string
  email?: string
  emailVerified?: boolean
  firstName?: string
  lastName?: string
  enabled?: boolean
}

/** The fields the api reads of Keycloak's `CredentialRepresentation`. */
export interface KeycloakCredentialRepresentation {
  id: string
  type: string
}

/** The fields the api reads and sends of Keycloak's `RoleRepresentation`. */
export interface KeycloakRoleRepresentation {
  id: string
  name: string
}

/** A Keycloak user as the staff module sees it. */
export interface KeycloakUser {
  id: string
  /** Lower-cased and trimmed; '' when Keycloak holds none. */
  email: string
  emailVerified: boolean
  /** A disabled account cannot sign in: it is never invited. */
  enabled: boolean
  firstName: string | null
  lastName: string | null
}

/** Names are null for an invitee nobody named (a centre's first admin, PLT-1): Keycloak asks on first sign-in. */
export interface NewKeycloakUser {
  email: string
  firstName: string | null
  lastName: string | null
}

/**
 * Trial design §3.1: a self-service trial's account. Its e-mail is the username (under `TRIAL_ACCOUNT_EMAIL_DOMAIN`,
 * which receives nothing), its password is shown once to the visitor, `locale` is the site page's language.
 */
export interface NewTrialKeycloakUser {
  email: string
  password: string
  locale: string
  /** The realm's user profile requires both: a user without them is refused at sign-in. */
  firstName: string
  lastName: string
}

/**
 * What `POST /users` is sent for a trial account: verified, a permanent password, no required action, no realm role,
 * and disabled until its trial is ready (`KeycloakAdminService.enableUser`).
 */
export interface KeycloakTrialUserRepresentation {
  username: string
  email: string
  emailVerified: true
  enabled: false
  requiredActions: []
  firstName: string
  lastName: string
  attributes: { locale: string[] }
  credentials: { type: 'password'; value: string; temporary: false }[]
}

/**
 * Keycloak's `ClientRepresentation`: the api reads and writes the redirect URIs only, and sends every other field
 * back as it read it (a `PUT` replaces the client).
 */
export interface KeycloakClientRepresentation {
  id: string
  clientId: string
  redirectUris?: string[]
  attributes?: Record<string, string>
  [field: string]: unknown
}

/** Keycloak's required-action aliases the invitation e-mail may carry. */
export enum KeycloakRequiredActionEnum {
  UPDATE_PASSWORD = 'UPDATE_PASSWORD',
  CONFIGURE_TOTP = 'CONFIGURE_TOTP',
  VERIFY_EMAIL = 'VERIFY_EMAIL',
}

/** What the staff-role reconciliation found and did for one account (ADR-0035 draft). */
export enum StaffRoleOutcomeEnum {
  REVOKED = 'revoked',
  GRANTED = 'granted',
  /** A keeping membership, and the role already effective. */
  HELD = 'held',
  /** No keeping membership, and no `staff` held, directly or through a composite. */
  NOT_HELD = 'not_held',
  /** Never revoked: a platform admin holds `staff` through `platform_admin`. */
  PLATFORM_ADMIN = 'platform_admin',
  /** Held only through a group or another composite, which the service account cannot change. */
  INHERITED = 'inherited',
  /** Left as it is: no membership qualifies for a grant, but one was written in the last minutes (in flight). */
  IN_FLIGHT = 'in_flight',
  /** Deleted in Keycloak: nothing to grant or revoke. */
  NOT_FOUND = 'not_found',
}
