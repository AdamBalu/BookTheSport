import { LoadSwap } from './LoadSwap'

import type { ReactNode } from 'react'

// A skeleton in a branch of its own, where the content replacing it has its own motion: the same delay as LoadSwap, so
// a quick answer never flashes it. The branch's condition comes from useSkeletonHold, which gives it the same minimum.
export const LateSkeleton = ({ inline = false, children }: { inline?: boolean; children: ReactNode }) => (
  <LoadSwap loading inline={inline} skeleton={children}>
    {null}
  </LoadSwap>
)
