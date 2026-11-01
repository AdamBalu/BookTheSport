import { LoadSwap } from './LoadSwap'

import type { ReactNode } from 'react'

// A skeleton in a branch of its own, where the content replacing it has its own motion: the same delay as LoadSwap, so
// a quick answer never flashes it.
export const LateSkeleton = ({ children }: { children: ReactNode }) => (
  <LoadSwap loading skeleton={children}>
    {null}
  </LoadSwap>
)
