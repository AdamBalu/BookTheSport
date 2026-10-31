import { useTranslation } from 'react-i18next'

import { useCentre } from 'src/centre/useCentre'

import { rulesCodecs } from './bookingRules.format'

import type { TimeUnit } from 'src/api/model'

const UNITS: readonly TimeUnit[] = ['minutes', 'hours', 'days']
const COUNT = '{{count}}'

// The rules cells' codecs in the current language and the centre currency. A unit is read in any language's words
// for it, so a value typed before a language switch still parses.
export const useRulesFormat = () => {
  const { t, i18n } = useTranslation()
  const { currency } = useCentre()
  const words = (unit: TimeUnit) =>
    Object.keys(i18n.store.data).flatMap((language) => {
      const forms: unknown = i18n.getFixedT(language)('bookingRules.unit', { returnObjects: true })
      if (typeof forms !== 'object' || forms === null) return []
      return Object.entries(forms)
        .filter(([key]) => key === unit || key.startsWith(`${unit}_`))
        .map(([, text]) => String(text).replace(COUNT, '').trim())
    })
  const suffixes = Object.fromEntries(UNITS.map((unit) => [unit, words(unit)])) as Record<TimeUnit, string[]>
  return {
    locale: i18n.language,
    ...rulesCodecs({
      locale: i18n.language,
      currency,
      suffixes,
      unitText: (unit, count) => t(`bookingRules.unit.${unit}`, { count }),
    }),
  }
}
