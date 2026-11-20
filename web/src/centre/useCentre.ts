import { createContext, use } from 'react'

import type { CentreContextDto, CentreLookDto } from 'src/api/model'

export const CurrentCentreContext = createContext<CentreContextDto | null>(null)

// Publishing a look swaps the shell's theme and centre in place; no reload (design §9).
export const ApplyCentreLookContext = createContext<(look: CentreLookDto) => void>(() => undefined)

export const useCentre = (): CentreContextDto => {
  const centre = use(CurrentCentreContext)
  if (!centre) throw new Error('useCentre() needs a resolved centre above it (AppProviders)')
  return centre
}

// What the platform switched on here: from the boot script, so nothing flashes and nothing has to be asked.
export const useCentreModules = () => useCentre().modules

// The centre's gateway takes test payments only: the pay buttons say the payment is simulated, so nobody fears a charge.
export const usePaymentsTestMode = () => useCentre().paymentsTestMode

export const useApplyCentreLook = () => use(ApplyCentreLookContext)
