import { createContext, use } from 'react'

import type { CentreContextDto } from 'src/api/model'

export const CurrentCentreContext = createContext<CentreContextDto | null>(null)

export const useCentre = (): CentreContextDto => {
  const centre = use(CurrentCentreContext)
  if (!centre) throw new Error('useCentre() needs a resolved centre above it (AppProviders)')
  return centre
}
