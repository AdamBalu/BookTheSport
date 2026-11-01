import { useCallback, useState } from 'react'
import { useMediaQuery } from '@mui/material'

import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { receptionCalendar: cal } = mockupTokens
const PANEL_COLUMN = cal.panelWidth + tokens.space.section

// Whether the grid scrolls in its own box: on a touch screen, or when the courts do not fit the room they end up with.
// That is measured on the row around the grid, less the panel's column, so the answer holds for the whole of the
// panel's animation: the grid neither renders with every frame nor changes its columns half way through.
export const useBoxedGrid = (needed: number, panelMounted: boolean) => {
  const coarse = useMediaQuery('(pointer: coarse)')
  const wide = useMediaQuery(`(min-width: ${px(cal.panelWide)})`, { noSsr: true })
  const [row, setRow] = useState(0)
  const ref = useCallback((node: HTMLDivElement | null) => {
    // A load swap around the grid has no box of its own to measure.
    let parent = node?.parentElement
    while (parent && getComputedStyle(parent).display === 'contents') parent = parent.parentElement
    if (!parent) return undefined
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setRow(entry.contentRect.width)
    })
    observer.observe(parent)
    return () => {
      observer.disconnect()
    }
  }, [])
  const room = panelMounted && wide ? row - PANEL_COLUMN : row
  return { boxed: coarse || (row > 0 && needed > room), ref }
}
