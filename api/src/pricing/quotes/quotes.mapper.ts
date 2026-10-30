import { Injectable } from '@nestjs/common'

import { CurrencyEnum } from '../../centre/centre-context.enum'
import type { ChargeUnit, Currency, PriceUnit, Quote, QuoteLine } from '../engine/pricing.types'
import { QuoteDto, QuoteLineDto } from './quotes.dto'
import { QuoteChargeUnitEnum, QuoteLineKindEnum, QuotePriceUnitEnum } from './quotes.enum'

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

@Injectable()
export class QuotesMapper {
  mapQuoteToDto(quote: Quote, extra: QuoteExtra): QuoteDto {
    return {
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
    }
  }
}
