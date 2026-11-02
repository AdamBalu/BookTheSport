import { useTranslation } from 'react-i18next'

import { BulbIcon, IndoorIcon, SunIcon } from 'src/components/icons/icons'
import { SURFACE_ICON } from 'src/components/icons/surfaceIcon'
import { courtSurfaceLabel } from 'src/utils/surfaceLabel'

import type { CourtSurface } from 'src/api/model'

type Court = { surface: CourtSurface | null; surfaceName: string | null; indoor: boolean; floodlights?: boolean }

// A court's attributes as icons with what each means (RES-8): its surface, indoor or outdoor, floodlights.
export const useCourtAttributes = () => {
  const { t, i18n } = useTranslation()
  return ({ surface, surfaceName, indoor, floodlights = false }: Court) => [
    ...(surface
      ? [
          {
            key: 'surface',
            icon: SURFACE_ICON[surface],
            label: courtSurfaceLabel({ surface, surfaceName }, t, i18n.language),
          },
        ]
      : []),
    indoor
      ? { key: 'indoor', icon: <IndoorIcon />, label: t('booking.attributes.indoor') }
      : { key: 'outdoor', icon: <SunIcon />, label: t('booking.attributes.outdoor') },
    ...(floodlights ? [{ key: 'floodlights', icon: <BulbIcon />, label: t('booking.attributes.floodlights') }] : []),
  ]
}
