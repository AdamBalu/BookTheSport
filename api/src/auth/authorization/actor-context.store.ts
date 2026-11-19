import { Injectable } from '@nestjs/common'
import { ClsService, ClsStore } from 'nestjs-cls'

import { StaffAccess } from './staff-access.reader'
import { SupportAccess } from './support-grant.reader'

/** Who is calling, as `AccessGuard` established it for this request. */
export interface ActorContext {
  /** The token `sub` (Keycloak user id). */
  subject: string
  email: string
  emailVerified: boolean
  /** The token's `amr` contains `otp`. */
  twoFactor: boolean
  /** Realm role `platform_admin` and signed in with 2FA (XC-20). */
  platformAdmin: boolean
  /** The active membership at the resolved centre, or null (customer, platform admin, no centre). */
  staff: StaffAccess | null
  /**
   * XC-20: a platform admin with 2FA and no membership here, holding an active support grant at the resolved centre.
   * Null for everyone else; a staff member who is also a platform admin is staff.
   */
  support: SupportAccess | null
  /**
   * Trial design §3.2: the admin of a live self-service trial, let onto its staff routes without OTP (`twoFactor` stays
   * false). Set only when true, so audit can tell a trial admin from staff.
   */
  trial?: true
}

interface ActorClsStore extends ClsStore {
  actor?: ActorContext
}

/** The typed CLS key `actor`: set by `AccessGuard` on every `Access.*` route, read by the handlers behind it. */
@Injectable()
export class ActorContextStore {
  constructor(private readonly cls: ClsService<ActorClsStore>) {}

  get(): ActorContext {
    const actor = this.find()
    if (!actor) throw new Error('The actor context is read outside a route guarded by Access.*.')
    return actor
  }

  /** The caller of an `Access.optionalSignIn()` route: null for a guest (no `Authorization` header). */
  find(): ActorContext | null {
    return (this.cls.isActive() ? this.cls.get('actor') : undefined) ?? null
  }

  set(actor: ActorContext): void {
    this.cls.set('actor', actor)
  }
}
