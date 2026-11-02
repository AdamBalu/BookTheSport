import { Injectable } from '@nestjs/common'

import { CurrencyEnum } from '../../centre/centre-context.enum'
import type {
  ChargeUnit,
  Currency,
  PriceUnit,
  Quote,
  QuoteLine,
  QuoteOutcome,
  UnpricedReason,
} from '../engine/pricing.types'
import { UnpricedReasonEnum } from '../price-lists/price-lists.enum'
import { DeskQuoteDto, QuoteDto, QuoteLineDto, QuoteVatDto, UnpricedQuoteDto } from './quotes.dto'
import { QuoteChargeUnitEnum, QuoteLineKindEnum, QuotePriceUnitEnum } from './quotes.enum'

/** A quote and the names of the groups it may name (the answer's `appliedGroups`). */
export interface PricedQuote {
  quote: Quote
  groupNames: ReadonlyMap<string, string>
}

/** An order's courts priced (display order: sort order, then id), its total and its fingerprint (`orderFingerprint`). */
export interface OrderQuote {
  courts: (PricedQuote & { resourceId: string })[]
  totalMinor: number
  fingerprint: string
}

/** The names of the centre's groups by id: `appliedGroups` shows them. */
export interface QuoteExtra {
  groupNames: ReadonlyMap<string, string>
}

const CURRENCIES: Record<Currency, CurrencyEnum> = { CZK: CurrencyEnum.CZK, EUR: CurrencyEnum.EUR }
const PRICE_UNITS: Record<PriceUnit, QuotePriceUnitEnum> = {
  per_hour: QuotePriceUnitEnum.PER_HOUR,
  per_slot: QuotePriceUnitEnum.PER_SLOT,
}
const CHARGE_UNITS: Record<ChargeUnit, QuoteChargeUnitEnum> = {
  per_booking: QuoteChargeUnitEnum.PER_BOOKING,
  per_hour: QuoteChargeUnitEnum.PER_HOUR,
}

export const UNPRICED_REASONS: Record<UnpricedReason, UnpricedReasonEnum> = {
  no_price_list: UnpricedReasonEnum.NO_PRICE_LIST,
  no_price_row: UnpricedReasonEnum.NO_PRICE_ROW,
  no_price: UnpricedReasonEnum.NO_PRICE,
}

@Injectable()
export class QuotesMapper {
  mapUnpricedToDto(unpriced: Extract<QuoteOutcome, { ok: false }>): UnpricedQuoteDto {
    return { priced: false, reason: UNPRICED_REASONS[unpriced.reason], date: unpriced.date, minute: unpriced.minute }
  }

  mapQuoteToDto(quote: Quote, extra: QuoteExtra): QuoteDto {
    return {
      priced: true,
      currency: CURRENCIES[quote.currency],
      totalMinor: quote.totalMinor,
      regularTotalMinor: quote.regularTotalMinor,
      appliedGroups: quote.appliedGroupIds.map((groupId) => ({ groupId, name: extra.groupNames.get(groupId) ?? '' })),
      lines: quote.lines.map((line) => this.mapQuoteLineToDto(line)),
      vat: quote.vat.map(({ rateBp, grossMinor, vatMinor }) => ({ rateBp, grossMinor, vatMinor })),
      slots: quote.slots.map(({ startsAt, endsAt, amountMinor, groupId }) => ({
        startsAt,
        endsAt,
        amountMinor,
        groupId,
      })),
      fingerprint: quote.fingerprint,
      quotedAt: quote.quotedAt,
    }
  }

  /**
   * A desk order's quote (reception-calendar G-R12): the courts' quotes summed (totals, VAT per rate in first-seen
   * order), concatenated (lines, slots) and their groups merged (first-seen order), with the order's fingerprint; for
   * one court that is its quote. `courts` lists each court's own total, fingerprint and lines.
   */
  mapDeskQuoteToDto(order: OrderQuote): DeskQuoteDto {
    const mapped = order.courts.map(({ resourceId, quote, groupNames }) => ({
      resourceId,
      dto: this.mapQuoteToDto(quote, { groupNames }),
    }))
    const quotes = mapped.map(({ dto }) => dto)
    const [first] = quotes
    if (!first) throw new Error('A desk quote has at least one court.')
    const vat = new Map<number, QuoteVatDto>()
    for (const { rateBp, grossMinor, vatMinor } of quotes.flatMap((q) => q.vat)) {
      const sum = vat.get(rateBp) ?? { rateBp, grossMinor: 0, vatMinor: 0 }
      vat.set(rateBp, { rateBp, grossMinor: sum.grossMinor + grossMinor, vatMinor: sum.vatMinor + vatMinor })
    }
    const groups = new Map(quotes.flatMap((q) => q.appliedGroups).map((group) => [group.groupId, group]))
    return {
      priced: true,
      currency: first.currency,
      totalMinor: order.totalMinor,
      regularTotalMinor: quotes.reduce((total, q) => total + q.regularTotalMinor, 0),
      appliedGroups: [...groups.values()],
      lines: quotes.flatMap((q) => q.lines),
      vat: [...vat.values()],
      slots: quotes.flatMap((q) => q.slots),
      fingerprint: order.fingerprint,
      quotedAt: first.quotedAt,
      courts: mapped.map(({ resourceId, dto: { totalMinor, fingerprint, lines } }) => ({
        resourceId,
        totalMinor,
        fingerprint,
        lines,
      })),
    }
  }

  private mapQuoteLineToDto(line: QuoteLine): QuoteLineDto {
    switch (line.kind) {
      case 'court_time':
        return {
          kind: QuoteLineKindEnum.COURT_TIME,
          priceListId: line.priceListId,
          priceRowId: line.priceRowId,
          groupId: line.groupId,
          band: { ...line.band, weekdays: [...line.band.weekdays] },
          startsAt: line.startsAt,
          endsAt: line.endsAt,
          minutes: line.minutes,
          unit: PRICE_UNITS[line.unit],
          unitPriceMinor: line.unitPriceMinor,
          amountMinor: line.amountMinor,
          vatRateBp: line.vatRateBp,
        }
      case 'surcharge':
        return {
          kind: QuoteLineKindEnum.SURCHARGE,
          priceListId: line.priceListId,
          surchargeId: line.surchargeId,
          name: line.name,
          unit: CHARGE_UNITS[line.unit],
          minutes: line.minutes,
          unitPriceMinor: line.unitPriceMinor,
          amountMinor: line.amountMinor,
          vatRateBp: line.vatRateBp,
        }
      case 'add_on':
        return {
          kind: QuoteLineKindEnum.ADD_ON,
          addOnId: line.addOnId,
          name: line.name,
          unit: CHARGE_UNITS[line.unit],
          quantity: line.quantity,
          unitPriceMinor: line.unitPriceMinor,
          amountMinor: line.amountMinor,
          vatRateBp: line.vatRateBp,
        }
      case 'discount':
        throw new Error('The quote routes take no code: only a checkout or a move prices a discount.')
    }
  }
}
