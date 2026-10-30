import { useTranslation } from 'react-i18next'

import { instantParts } from 'src/utils/instantText'

// The browser's own zone: the platform console has no centre, so its times are on the operator's clock.
export const BROWSER_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

// "dnes 9:40" inside a sentence, "Dnes 9:40" at the start of a cell, "zítra v 9:40", else "10. 10. 16:20"; `absolute`
// always writes the date ("Platí do 1. 11. 14:00").
export const useInstantText = (timeZone: string) => {
  const { t, i18n } = useTranslation()
  return (iso: string, { start = false, absolute = false }: { start?: boolean; absolute?: boolean } = {}) => {
    const { day, date, time } = instantParts(iso, timeZone, i18n.language)
    if (day === null || absolute) return t('common.instant.date', { date, time })
    return t(`common.instant.${day}${start ? 'Start' : ''}`, { time })
  }
}
