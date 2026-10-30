import { Injectable } from '@nestjs/common'

import { PlatformCentresService } from './centres/platform-centres.service'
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
    private readonly centres: PlatformCentresService,
  ) {}

  /** Mirrors the caller's account (step 1), then reads it back (step 2), with the centres' base domain. */
  async get(): Promise<PlatformMeDto> {
    const id = await this.actor.accountId()
    const account = await this.platformDb.run((tx) =>
      tx.userAccount.findUniqueOrThrow({ where: { id }, select: { email: true, firstName: true, lastName: true } }),
    )
    return this.mapper.mapPlatformMeToDto(account, { centreBaseDomain: this.centres.centreBaseDomain() })
  }
}
