import { Injectable } from '@nestjs/common'

import { KeycloakUser, KeycloakUserRepresentation, NewKeycloakUser } from './keycloak-admin.dto'

/** Keycloak answers '' or omits a name it does not have. */
const nonEmpty = (value: string | undefined): string | null => (value === undefined || value === '' ? null : value)

@Injectable()
export class KeycloakAdminMapper {
  mapKeycloakUserFromRepresentation(user: KeycloakUserRepresentation): KeycloakUser {
    return {
      id: user.id,
      email: (user.email ?? '').trim().toLowerCase(),
      emailVerified: user.emailVerified === true,
      // Keycloak always sends it; a representation without it counts as disabled (fail closed).
      enabled: user.enabled === true,
      firstName: nonEmpty(user.firstName),
      lastName: nonEmpty(user.lastName),
    }
  }

  /** Enabled, e-mail not verified until the invitee completes VERIFY_EMAIL, username = the e-mail (email-as-username realm). */
  createKeycloakUserRepresentation(user: NewKeycloakUser): Omit<KeycloakUserRepresentation, 'id'> {
    return {
      username: user.email,
      email: user.email,
      emailVerified: false,
      firstName: user.firstName,
      lastName: user.lastName,
      enabled: true,
    }
  }
}
