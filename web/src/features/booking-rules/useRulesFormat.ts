import { useTranslation } from 'react-i18next'

import { useCentre } from 'src/centre/useCentre'
import { formatMoney } from 'src/utils/money'

import { feeCodec, parseAmount, parseWhole, thresholdCodec } from './bookingRules.format'

import type { FeeKind, TimeUnit } from 'src/api/model'

export type Codec = { parse: (text: string) => number | null; format: (value: number) => string }

// How each rules cell reads and writes its number in the current language and the centre currency.
export const useRulesFormat = () => {
  const { t, i18n } = useTranslation()
  const { currency } = useCentre()
  const locale = i18n.language
  const minutes: Codec = { parse: parseWhole, format: (value) => t('bookingRules.unit.minutes', { count: value }) }
  const days: Codec = { parse: parseWhole, format: (value) => t('bookingRules.unit.days', { count: value }) }
  const count: Codec = { parse: parseWhole, format: String }
  const money: Codec = {
    parse: (text) => parseAmount(text, locale),
    format: (minor) => formatMoney(minor, currency, locale),
  }
  const fee = (feeKind: FeeKind): Codec => feeCodec(feeKind, locale, currency)
  const threshold = (unit: TimeUnit): Codec => thresholdCodec(unit, t)
  return {
    locale,
    minutes,
    days,
    count,
    money,
    fee,
    threshold,
    values: {
      minutes: minutes.format,
      days: days.format,
      money: money.format,
      fee: (feeKind: FeeKind, value: number) => fee(feeKind).format(value),
      threshold: (tier: { unit: TimeUnit }, value: number) => threshold(tier.unit).format(value),
    },
  }
}
