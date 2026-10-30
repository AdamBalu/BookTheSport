import type { TFunction } from 'i18next'
import type { PlatformCentreDto } from 'src/api/model'

// "CZK · čeština · Europe/Prague" under the centre's name (screen-platform-centres).
export const centreMeta = ({ currency, defaultLanguage, timezone }: PlatformCentreDto, t: TFunction) =>
  t('platform.centres.meta', {
    currency,
    language: t(`platform.centres.language.${defaultLanguage}`),
    timezone,
  })

export const TIME_ZONES = Intl.supportedValuesOf('timeZone')
