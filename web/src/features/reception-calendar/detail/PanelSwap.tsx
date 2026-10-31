import { PanelContent } from './BookingPanel.styles'
import { useContentEntrance } from './useContentEntrance'

import type { ReactNode } from 'react'

type PanelSwapProps = {
  rising: boolean
  leaving: boolean
  children: ReactNode
}

export const PanelSwap = ({ rising, leaving, children }: PanelSwapProps) => {
  const entrance = useContentEntrance(rising)
  return (
    <PanelContent entrance={entrance} className={leaving ? 'leaving' : undefined} inert={leaving} aria-busy={leaving}>
      {children}
    </PanelContent>
  )
}
