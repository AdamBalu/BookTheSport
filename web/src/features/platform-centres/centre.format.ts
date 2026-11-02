import { moduleNames } from './moduleLive.format'

import type { TFunction } from 'i18next'
import type { PlatformCentreDto, PlatformCentreSummaryDto } from 'src/api/model'

// "4 centra · 1 pozastavené · bez přístupu k osobním údajům zákazníků"; the suspended count only when there is one.
export const centresSummary = ({ active, suspended, prelive }: PlatformCentreSummaryDto, t: TFunction) => {
  const centres = t('platform.centres.count', { count: active + suspended + prelive })
  return suspended === 0
    ? t('platform.centres.summary', { centres })
    : t('platform.centres.summarySuspended', {
        centres,
        suspended: t('platform.centres.suspendedCount', { count: suspended }),
      })
}

// "CZK · čeština · Europe/Prague" under the centre's name (screen-platform-centres).
export const centreMeta = ({ currency, defaultLanguage, timezone }: PlatformCentreDto, t: TFunction) =>
  t('platform.centres.meta', {
    currency,
    language: t(`platform.centres.language.${defaultLanguage}`),
    timezone,
  })

// "Vypnuto: Rezervace, Kredit" under the meta line (G-CM1); nothing when every module is on.
export const centreModulesOff = ({ modulesOff }: PlatformCentreDto, t: TFunction) =>
  modulesOff.length === 0 ? null : t('platform.centres.modules.off', { names: moduleNames(modulesOff, t) })

export const TIME_ZONES = Intl.supportedValuesOf('timeZone')
