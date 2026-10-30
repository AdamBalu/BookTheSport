import { useTranslation } from 'react-i18next'

import { BulbIcon, CarpetIcon, ClayIcon, HardIcon, IndoorIcon, SunIcon } from 'src/components/icons/icons'
import { capitalize } from 'src/utils/capitalize'

import type { ReactNode } from 'react'
import type { CourtSurface } from 'src/api/model'

type Court = { surface: CourtSurface | null; indoor: boolean; floodlights?: boolean }

const SURFACE_ICON: Record<CourtSurface, ReactNode> = {
  clay: <ClayIcon />,
  carpet: <CarpetIcon />,
  hard: <HardIcon />,
  concrete: <HardIcon />,
  wood: <HardIcon />,
  artificial_grass: <CarpetIcon />,
  sand: <ClayIcon />,
  other: <HardIcon />,
}

// A court's attributes as icons with what each means (RES-8): its surface, indoor or outdoor, floodlights.
export const useCourtAttributes = () => {
  const { t, i18n } = useTranslation()
  return ({ surface, indoor, floodlights = false }: Court) => [
    ...(surface
      ? [
          {
            key: 'surface',
            icon: SURFACE_ICON[surface],
            label: capitalize(t(`catalogue.surface.${surface}`), i18n.language),
          },
        ]
      : []),
    indoor
      ? { key: 'indoor', icon: <IndoorIcon />, label: t('booking.attributes.indoor') }
      : { key: 'outdoor', icon: <SunIcon />, label: t('booking.attributes.outdoor') },
    ...(floodlights ? [{ key: 'floodlights', icon: <BulbIcon />, label: t('booking.attributes.floodlights') }] : []),
  ]
}
