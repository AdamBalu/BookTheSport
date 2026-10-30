import { Injectable } from '@nestjs/common'
import { Request } from 'express'
import { CLS_REQ, ClsService, ClsStore } from 'nestjs-cls'

import { AuthenticatedUser } from '../auth/authentication/jwt.types'
import { UserAccountService } from '../identity/user-account.service'
import { PlatformDb } from './db/platform-db.service'

interface PlatformActorClsStore extends ClsStore {
  platformAccountId?: Promise<string>
}

/** The request nestjs-cls saves (`CLS_REQ`); passport has set `user` by the time a handler runs. */
type ClsRequest = Request & { user?: AuthenticatedUser }

/**
 * The calling platform admin as an audit actor (design §2): their `UserAccount`, upserted from the token at most once
 * per request, in its own `PlatformDb.run` step. A platform admin may never have called `/me`, which needs a centre.
 */
@Injectable()
export class PlatformActor {
  constructor(
    private readonly cls: ClsService<PlatformActorClsStore>,
    private readonly platformDb: PlatformDb,
    private readonly accounts: UserAccountService,
  ) {}

  /** The `UserAccount` id, the actor of platform writes. A step of its own: call it between steps, never inside one. */
  accountId(): Promise<string> {
    const cached = this.cls.get('platformAccountId')
    if (cached) return cached
    const user = this.cls.get<ClsRequest | undefined>(CLS_REQ)?.user
    if (!user) throw new Error('PlatformActor is read outside a route guarded by Access.platformAdmin().')
    const accountId = this.platformDb.run((tx) => this.accounts.sync(tx, user))
    this.cls.set('platformAccountId', accountId)
    return accountId
  }
}
