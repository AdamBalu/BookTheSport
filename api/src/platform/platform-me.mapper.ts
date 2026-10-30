import { Injectable } from '@nestjs/common'

import { UserAccount } from '../../generated/prisma'
import { PlatformMeDto } from './platform-me.dto'

@Injectable()
export class PlatformMeMapper {
  mapPlatformMeToDto(account: Pick<UserAccount, 'email' | 'firstName' | 'lastName'>): PlatformMeDto {
    return { email: account.email, firstName: account.firstName, lastName: account.lastName }
  }
}
