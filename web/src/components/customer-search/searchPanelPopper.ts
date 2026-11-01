import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

import { PANEL_ROOM_VAR } from './CustomerSearchField.styles'

import type { PopperProps } from '@mui/material'

const { customerSearch: cs } = mockupTokens

type PopperModifiers = NonNullable<PopperProps['modifiers']>

// The field's width, and at most the room on the roomier side of the field. Set before Popper decides, so `flip` sees
// the height the panel will really have: it stays below when it fits there and otherwise takes the roomier side.
const fitToWindow: PopperModifiers[number] = {
  name: 'fitToWindow',
  enabled: true,
  phase: 'beforeRead',
  fn: ({ state }) => {
    const { reference, popper } = state.elements
    const field = reference.getBoundingClientRect()
    const height = window.visualViewport?.height ?? window.innerHeight
    const room = Math.max(field.top, height - field.bottom) - cs.panelOffset - cs.panelWindowMargin
    popper.style.width = px(field.width)
    popper.style.setProperty(PANEL_ROOM_VAR, px(Math.max(0, room)))
    state.rects.popper = { ...state.rects.popper, width: popper.offsetWidth, height: popper.offsetHeight }
  },
  // Popper does not watch its own size, and the panel's skeleton and rows change it.
  effect: ({ state, instance }) => {
    const observer = new ResizeObserver(() => {
      void instance.update()
    })
    observer.observe(state.elements.popper)
    return () => {
      observer.disconnect()
    }
  },
}

export const SEARCH_POPPER_MODIFIERS: PopperModifiers = [
  fitToWindow,
  { name: 'offset', options: { offset: [0, cs.panelOffset] } },
  { name: 'flip', options: { padding: cs.panelWindowMargin } },
]

// `fixed`: a panel low in the window never lengthens the page behind it.
export const SEARCH_POPPER_OPTIONS: PopperProps['popperOptions'] = { strategy: 'fixed' }
