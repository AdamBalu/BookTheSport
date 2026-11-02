import { capitalize } from './capitalize'

import type { TFunction } from 'i18next'
import type { CourtSurface } from 'src/api/model'

type NamedSurface = { surface: CourtSurface; surfaceName: string | null }

// One court's surface: the name an `other` surface was given, else the enum's label. Anything grouping courts by
// surface (the booking filter, price lists) reads the enum, because it holds every named surface at once.
export const courtSurfaceLabel = ({ surface, surfaceName }: NamedSurface, t: TFunction, locale: string) =>
  surfaceName ?? capitalize(t(`catalogue.surface.${surface}`), locale)
