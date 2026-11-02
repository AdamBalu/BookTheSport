import { capitalize } from './capitalize'

import type { TFunction } from 'i18next'
import type { CourtSurface } from 'src/api/model'

type NamedSurface = { surface: CourtSurface; surfaceName: string | null }

// One court's surface: the name an `other` surface was given, else the enum's label. Anything grouping courts by
// surface (the booking filter, price lists) reads the enum, because it holds every named surface at once.
export const courtSurfaceLabel = ({ surface, surfaceName }: NamedSurface, t: TFunction, locale: string) =>
  surfaceName ?? capitalize(t(`catalogue.surface.${surface}`), locale)

// A name the centre gave is always shown, as the admin field promises; an unnamed surface only when it tells courts
// apart, so an all-clay sport does not repeat "Antuka" on every court.
export const showsCourtSurfaces = (
  courts: readonly { surface: CourtSurface | null; surfaceName: string | null }[],
  t: TFunction,
  locale: string,
) =>
  courts.some(({ surfaceName }) => surfaceName !== null) ||
  new Set(
    courts.flatMap(({ surface, surfaceName }) =>
      surface ? [courtSurfaceLabel({ surface, surfaceName }, t, locale)] : [],
    ),
  ).size > 1
