import { Injectable } from '@nestjs/common'

import { PlatformDb } from './db/platform-db.service'
import { PlatformActor } from './platform-actor.service'
import { PlatformMeDto } from './platform-me.dto'
import { PlatformMeMapper } from './platform-me.mapper'

@Injectable()
export class PlatformMeService {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly actor: PlatformActor,
    private readonly mapper: PlatformMeMapper,
  ) {}

  /** Mirrors the caller's account (step 1), then reads it back (step 2). */
  async get(): Promise<PlatformMeDto> {
    const id = await this.actor.accountId()
    const account = await this.platformDb.run((tx) =>
      tx.userAccount.findUniqueOrThrow({ where: { id }, select: { email: true, firstName: true, lastName: true } }),
    )
    return this.mapper.mapPlatformMeToDto(account)
  }
}
