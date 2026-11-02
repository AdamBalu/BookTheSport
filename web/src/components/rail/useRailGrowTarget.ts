import { type FocusEvent, type PointerEvent, useContext } from 'react'

import { RailGrowContext, type RailGrowItem } from './railGrow.context'

// The handlers that make an element of the rail grow: a pointer that can hover, or keyboard focus. A tap neither hovers
// nor shows a focus ring, so touch shows nothing.
export const useRailGrowTarget = (item: RailGrowItem) => {
  const api = useContext(RailGrowContext)
  if (api === null) return {}
  return {
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType !== 'touch') api.enter(event.currentTarget, item)
    },
    onPointerLeave: (event: PointerEvent<HTMLElement>) => {
      api.leave(event.relatedTarget)
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (event.currentTarget.matches(':focus-visible')) api.focus(event.currentTarget, item)
    },
    onBlur: () => {
      api.blur()
    },
  }
}
