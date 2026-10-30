import { Injectable } from '@nestjs/common'

import type { PricingList, QuoteOutcome, UnpricedReason } from '../engine/pricing.types'
import { QuotesMapper } from '../quotes/quotes.mapper'
import { SavePriceListDto } from './price-lists.dto'
import { UnpricedReasonEnum } from './price-lists.enum'
import { PricePreviewDto } from './price-preview.dto'

/** The unsaved list's id in the engine and in the preview's lines: it has none yet. */
const UNSAVED_PRICE_LIST_ID = '00000000-0000-0000-0000-000000000000'

/** The names of the centre's groups by id (the quote mapper's `appliedGroups`). */
export interface PricePreviewExtra {
  groupNames: ReadonlyMap<string, string>
}

const REASONS: Record<UnpricedReason, UnpricedReasonEnum> = {
  no_price_list: UnpricedReasonEnum.NO_PRICE_LIST,
  no_price_row: UnpricedReasonEnum.NO_PRICE_ROW,
  no_price: UnpricedReasonEnum.NO_PRICE,
}

@Injectable()
export class PricePreviewMapper {
  constructor(private readonly quotesMapper: QuotesMapper) {}

  /** The editor's body as the engine's one candidate list (design §5): unsaved rows and surcharges have no id. */
  createPricingListFromDto(dto: SavePriceListDto): PricingList {
    return {
      id: UNSAVED_PRICE_LIST_ID,
      validFrom: dto.validFrom,
      validTo: dto.validTo,
      unit: dto.unit,
      vatRateBp: dto.vatRateBp,
      surfaceFilter: dto.surfaceFilter,
      indoorFilter: dto.indoorFilter,
      rows: dto.rows.map(({ cells, ...band }) => ({
        ...band,
        id: null,
        cells: new Map(cells.map((cell) => [cell.groupId, cell.amountMinor])),
      })),
      // Rest copies of the validated DTOs: every field is one the engine reads.
      surcharges: dto.surcharges.map(({ ...surcharge }) => ({ ...surcharge, id: null })),
    }
  }

  /** A priced outcome shows its total, lines and VAT as a quote does; an unpriced one only its reason. */
  mapPricePreviewToDto(outcome: QuoteOutcome, extra: PricePreviewExtra): PricePreviewDto {
    if (!outcome.ok) return { priced: false, reason: REASONS[outcome.reason], totalMinor: null, lines: [], vat: [] }
    const { totalMinor, lines, vat } = this.quotesMapper.mapQuoteToDto(outcome.quote, extra)
    return { priced: true, reason: null, totalMinor, lines, vat }
  }
}
