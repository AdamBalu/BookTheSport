import { Injectable } from '@nestjs/common'

import { UserAccount } from '../../generated/prisma'
import { PlatformMeDto } from './platform-me.dto'

export interface PlatformMeExtra {
  /** The base domain every centre's `webHost` is built from (`PlatformCentresService.centreBaseDomain`). */
  centreBaseDomain: string
}

@Injectable()
export class PlatformMeMapper {
  mapPlatformMeToDto(
    account: Pick<UserAccount, 'email' | 'firstName' | 'lastName'>,
    extra: PlatformMeExtra,
  ): PlatformMeDto {
    return {
      email: account.email,
      firstName: account.firstName,
      lastName: account.lastName,
      centreBaseDomain: extra.centreBaseDomain,
    }
  }
}
