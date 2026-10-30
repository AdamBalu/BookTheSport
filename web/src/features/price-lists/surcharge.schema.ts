import { z } from 'zod'

import {
  priceListsCreateBodySurchargesItemAmountMinorMax,
  priceListsCreateBodySurchargesItemNameMax,
} from 'src/api/zod/price-lists/price-lists.zod'
import { moneyInput, parseMoney } from 'src/utils/money'
import { plainName } from 'src/utils/plainText'

import { quarterMinute, timeText, windowSchema } from './band.schema'
import { INDOOR_CHOICES, indoorChoice, indoorValue, surfaceChoice, surfaceValue } from './priceList.schema'

import type { SurchargeValues } from './priceList.schema'

// The surcharge dialog (G5): the amount typed in the centre currency, the window in quarter-hours, the courts it
// applies to; "Jen kurty s osvětlením" off means any court.
export const surchargeSchema = windowSchema.safeExtend({
  name: plainName(priceListsCreateBodySurchargesItemNameMax),
  amount: z.string().refine((text) => {
    const minor = parseMoney(text)
    return minor !== null && minor <= priceListsCreateBodySurchargesItemAmountMinorMax
  }, 'priceLists.grid.priceInvalid'),
  unit: z.enum(['per_hour', 'per_booking']),
  indoor: z.enum(INDOOR_CHOICES),
  surface: z.string(),
  floodlit: z.boolean(),
})
export type SurchargeFormValues = z.input<typeof surchargeSchema>

export const toSurchargeFormValues = (surcharge: SurchargeValues | null, locale: string): SurchargeFormValues => ({
  name: surcharge?.name ?? '',
  amount: surcharge ? moneyInput(surcharge.amountMinor, locale) : '',
  unit: surcharge?.unit ?? 'per_hour',
  weekdays: surcharge?.weekdays ?? [],
  publicHoliday: surcharge?.publicHoliday ?? false,
  from: timeText(surcharge?.fromMinute ?? null),
  to: timeText(surcharge?.toMinute ?? null),
  indoor: indoorChoice(surcharge?.appliesIndoor ?? null),
  surface: surfaceChoice(surcharge?.appliesSurface ?? null),
  floodlit: surcharge?.appliesFloodlit === true,
})

export const surchargeOf = (values: SurchargeFormValues, key: string): SurchargeValues => ({
  key,
  name: values.name.normalize('NFC').trim(),
  amountMinor: parseMoney(values.amount) ?? 0,
  unit: values.unit,
  weekdays: values.weekdays,
  publicHoliday: values.publicHoliday,
  fromMinute: quarterMinute(values.from) ?? 0,
  toMinute: quarterMinute(values.to) ?? 0,
  appliesIndoor: indoorValue(values.indoor),
  appliesSurface: surfaceValue(values.surface),
  appliesFloodlit: values.floodlit ? true : null,
})
