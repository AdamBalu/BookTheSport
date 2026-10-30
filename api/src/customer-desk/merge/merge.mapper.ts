import { Injectable } from '@nestjs/common'

import { Prisma } from '../../../generated/prisma'
import { CustomerCardMapper, SIDE_PROFILE_SELECT } from '../card/customer-card.mapper'
import { MergePreviewDto } from './merge.dto'
import { MergeFillEnum, MergeRefusalEnum } from './merge.enum'

/** The two parties of a merge, as oriented by the caller: the duplicate is merged into the survivor. */
export interface MergePair<T> {
  survivor: T
  duplicate: T
}

type SideModel = Prisma.CustomerProfileGetPayload<{ select: typeof SIDE_PROFILE_SELECT }>

export interface MergePreviewExtra {
  refusal: MergeRefusalEnum | null
  moves: Record<string, number>
  revokedMemberships: number
  fills: MergeFillEnum[]
  carriesBlock: boolean
  /** Bookings ever confirmed per profile (the sides' `bookingCount`). */
  bookingCounts: ReadonlyMap<string, number>
}

@Injectable()
export class MergeMapper {
  constructor(private readonly cards: CustomerCardMapper) {}

  mapMergePreviewToDto(pair: MergePair<SideModel>, extra: MergePreviewExtra): MergePreviewDto {
    const side = (profile: SideModel) =>
      this.cards.mapProfileSideToDto(profile, extra.bookingCounts.get(profile.id) ?? 0)
    return {
      survivor: side(pair.survivor),
      duplicate: side(pair.duplicate),
      allowed: extra.refusal === null,
      refusal: extra.refusal,
      moves: extra.moves,
      revokedMemberships: extra.revokedMemberships,
      fills: extra.fills,
      carriesBlock: extra.carriesBlock,
    }
  }
}
