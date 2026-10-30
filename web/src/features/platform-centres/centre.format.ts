import { env } from 'src/config/env'

import type { TFunction } from 'i18next'
import type { PlatformCentreDto } from 'src/api/model'

// "CZK · čeština · Europe/Prague" under the centre's name (screen-platform-centres).
export const centreMeta = ({ currency, defaultLanguage, timezone }: PlatformCentreDto, t: TFunction) =>
  t('platform.centres.meta', {
    currency,
    language: t(`platform.centres.language.${defaultLanguage}`),
    timezone,
  })

// The console lives on the platform label of the base domain (design §2), so the subdomains sit beside it.
export const baseDomain = (platformHost = env.PLATFORM_HOST ?? '') => platformHost.slice(platformHost.indexOf('.') + 1)

export const TIME_ZONES = Intl.supportedValuesOf('timeZone')
