import { Injectable } from '@nestjs/common'

import { BookingOrigin, BookingStatus } from '../../../generated/prisma'
import {
  countedItem,
  ModuleLiveItem,
  ModuleLiveKindEnum,
  ModuleLiveSource,
  TenantTx,
} from '../../platform/centres/module-live.port'
import { CentreModuleEnum } from '../../tenancy/centre-modules'

/**
 * Benefit cards: a use still to confirm on an open booking (§5). The booking's side is `OPEN_WHERE` of
 * `BookingCompletionService`, repeated here as this module reads booking tables through Prisma only (depcruise
 * `benefit-cards-not-to-domain`).
 */
@Injectable()
export class BenefitModuleLive implements ModuleLiveSource {
  readonly module = CentreModuleEnum.BENEFIT_CARDS

  async live(tx: TenantTx): Promise<ModuleLiveItem[]> {
    const uses = await tx.benefitCardUse.count({
      where: {
        cardsUsed: null,
        booking: {
          status: { in: [BookingStatus.confirmed_unpaid, BookingStatus.confirmed_paid] },
          origin: { not: BookingOrigin.imported_history },
          deletedAt: null,
        },
      },
    })
    return countedItem(ModuleLiveKindEnum.UNCONFIRMED_CARDS, uses)
  }
}
