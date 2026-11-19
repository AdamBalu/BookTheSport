import { useCentre } from 'src/centre/useCentre'
import { NotFoundView } from 'src/components/NotFoundView'

import type { ReactNode } from 'react'

// Design §3.3: what a trial centre cannot do is not there, as a module switched off is not (the api answers 409
// TRIAL_RESTRICTED anyway).
export const NotInTrial = ({ children }: { children: ReactNode }) =>
  useCentre().trial ? <NotFoundView /> : <>{children}</>
