import { use } from 'react'

import { CurrentCentreContext } from 'src/centre/useCentre'

export type LoaderVariant = 'rally' | 'dots'

// The one place that picks the loader. The owner's rule is a centre with an active racket sport; sport presets don't
// exist yet, so for now a known centre rallies and anything without one (the platform console) gets the dots.
export const useLoaderVariant = (): LoaderVariant => (use(CurrentCentreContext) === null ? 'dots' : 'rally')
