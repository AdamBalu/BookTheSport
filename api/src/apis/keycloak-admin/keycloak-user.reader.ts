import { Injectable } from '@nestjs/common'

import { KeycloakUser } from './keycloak-admin.dto'
import { KeycloakAdminService } from './keycloak-admin.service'

/**
 * The one read the identity mirror may make (platform-administration design §10 T6): a Keycloak user by id. Outside the
 * staff module, only this reader is reachable (dependency-cruiser `identity-reads-keycloak-users-only`).
 */
@Injectable()
export class KeycloakUserReader {
  constructor(private readonly admin: KeycloakAdminService) {}

  /** Null only for a definite "user not found"; any other failure, another 404 included, answers 503. */
  findUser(userId: string): Promise<KeycloakUser | null> {
    return this.admin.findUser(userId)
  }
}
