import { Injectable } from '@nestjs/common'

import { KeycloakAdminService } from './keycloak-admin.service'

/**
 * The one way a Keycloak user is ever deleted (customer-data-gdpr design §5.2, ADR draft C): the customer-data module
 * reaches Keycloak's writes only through it (dependency-cruiser `customer-data-deletes-keycloak-users-only`). Never called
 * inside a transaction. A platform admin is never deleted, by any path.
 */
@Injectable()
export class KeycloakUserEraser {
  constructor(private readonly admin: KeycloakAdminService) {}

  /** False also for a user Keycloak no longer has, so a resume after a lost answer can finish. A failure answers 503. */
  async isProtected(subject: string): Promise<boolean> {
    return (await this.admin.findPlatformAdmin(subject)) === true
  }

  /** Keycloak's own user-not-found counts as done. It reads the role itself, so no caller can skip the check. */
  async delete(subject: string): Promise<void> {
    if (await this.isProtected(subject)) throw new Error('A platform admin is never deleted.')
    await this.admin.deleteUser(subject)
  }
}
