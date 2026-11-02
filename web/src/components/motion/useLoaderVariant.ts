import { use } from 'react'

import { CurrentCentreContext } from 'src/centre/useCentre'

export type LoaderVariant = 'rally' | 'dots'

// The one place that picks the loader, from the boot script's value: no request, nothing waits.
export const useLoaderVariant = (): LoaderVariant =>
  use(CurrentCentreContext)?.offers.racketSport === true ? 'rally' : 'dots'
