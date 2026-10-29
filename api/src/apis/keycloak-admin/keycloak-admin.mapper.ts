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
      firstName: nonEmpty(user.firstName),
      lastName: nonEmpty(user.lastName),
    }
  }

  /** Enabled, e-mail not yet verified (the invitation's VERIFY_EMAIL proves it), username = e-mail (realm setting). */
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
