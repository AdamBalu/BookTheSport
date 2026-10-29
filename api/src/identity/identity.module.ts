import { Module } from '@nestjs/common'

import { UserAccountService } from './user-account.service'

/** The identity mirror, shared by the customer and staff modules (design §9 T4/T5). */
@Module({
  providers: [UserAccountService],
  exports: [UserAccountService],
})
export class IdentityModule {}
