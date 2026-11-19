import { HttpStatus, Injectable } from '@nestjs/common'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { NewTrialKeycloakUser } from './keycloak-admin.dto'
import { KeycloakAdminService } from './keycloak-admin.service'

/**
 * What the self-service trial may do in Keycloak (trial design §3.1, §1.3 steps 2, 6 and 7), and nothing else: create
 * its password-only account (no realm role, so no `staff` and no OTP) disabled, enable it once its trial is ready,
 * delete the one it just created when the signup cannot record it, and register its centre's web hosts. The trials
 * module reaches Keycloak only through it (dependency-cruiser `trials-keycloak-accounts-only`): it can never grant a
 * role. Never called inside a transaction.
 */
@Injectable()
export class KeycloakTrialAccounts {
  constructor(private readonly admin: KeycloakAdminService) {}

  /** The new, disabled user's id. A taken e-mail (a token collision with a live account) answers 503. */
  async create(user: NewTrialKeycloakUser): Promise<string> {
    const id = await this.admin.createTrialUser(user)
    if (id === null) {
      throw new AppException(HttpStatus.SERVICE_UNAVAILABLE, ErrorCodeEnum.IDENTITY_UNAVAILABLE, 'Service unavailable.')
    }
    return id
  }

  /** Step 7: only once the account is confined to its trial and holds its membership. */
  enable(subject: string): Promise<void> {
    return this.admin.enableUser(subject)
  }

  /** The user `create` just made, when its signup could not record it. A user already gone is done. */
  deleteCreated(subject: string): Promise<void> {
    return this.admin.deleteUser(subject)
  }

  registerWebHosts(hosts: string[]): Promise<void> {
    return this.admin.ensureWebRedirectHosts(hosts)
  }
}
