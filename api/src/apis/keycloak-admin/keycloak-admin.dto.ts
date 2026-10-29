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

export interface NewKeycloakUser {
  email: string
  firstName: string
  lastName: string
}

/** Keycloak's required-action aliases the invitation e-mail may carry. */
export enum KeycloakRequiredActionEnum {
  UPDATE_PASSWORD = 'UPDATE_PASSWORD',
  CONFIGURE_TOTP = 'CONFIGURE_TOTP',
  VERIFY_EMAIL = 'VERIFY_EMAIL',
}
