import { Injectable } from '@nestjs/common'

import { Prisma } from '../../../generated/prisma'
import { CustomerCardMapper, SIDE_PROFILE_SELECT } from '../card/customer-card.mapper'
import { DuplicatePairDto } from './duplicates.dto'
import { DuplicateReasonEnum } from './duplicates.enum'

type SideModel = Prisma.CustomerProfileGetPayload<{ select: typeof SIDE_PROFILE_SELECT }>

export interface DuplicatePairExtra {
  sides: ReadonlyMap<string, SideModel>
  /** Bookings ever confirmed per profile. */
  bookingCounts: ReadonlyMap<string, number>
}

@Injectable()
export class DuplicatesMapper {
  constructor(private readonly cards: CustomerCardMapper) {}

  /** Each pair with its older profile as `a`; a pair whose side RLS hid is dropped (it cannot be one of this centre). */
  mapArrayDuplicatePairToDto(
    pairs: readonly { aId: string; bId: string }[],
    extra: DuplicatePairExtra,
  ): DuplicatePairDto[] {
    return pairs.flatMap((pair) => {
      const first = extra.sides.get(pair.aId)
      const second = extra.sides.get(pair.bId)
      if (!first || !second) return []
      const [a, b] = first.createdAt <= second.createdAt ? [first, second] : [second, first]
      return [
        {
          a: this.cards.mapProfileSideToDto(a, extra.bookingCounts.get(a.id) ?? 0),
          b: this.cards.mapProfileSideToDto(b, extra.bookingCounts.get(b.id) ?? 0),
          reason: DuplicateReasonEnum.SAME_PHONE,
        },
      ]
    })
  }
}
