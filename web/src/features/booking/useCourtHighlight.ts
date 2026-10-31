import { useEffect, useMemo, useRef } from 'react'
import { useTheme } from '@mui/material/styles'

import { courtRule, courtsUnder, picksRule, tilesRule } from './courtHighlight'

const HOVER = '(hover: hover)'

type CourtHighlightOptions = {
  // The tiles are on screen: the pointer may mark from them and to them.
  active: boolean
  // What stays marked whatever the pointer does.
  kept: readonly string[]
  // A tile under the pointer marks its court's times.
  preview: boolean
}

// A highlight is one <style> rule, so the hundreds of chips and calendar cells never re-render. Only a pointer that hovers
// leads it: on touch a tap's pointerover would leave a mark behind.
export const useCourtHighlight = ({ active, kept, preview }: CourtHighlightOptions) => {
  const theme = useTheme()
  const style = useRef<HTMLStyleElement>(null)
  const colors = useMemo(
    () => ({ ring: theme.vars.palette.primary.main, fill: theme.vars.palette.accentTint }),
    [theme],
  )
  const keep = picksRule(kept, colors)

  useEffect(() => {
    const write = (css: string) => {
      if (style.current && style.current.textContent !== css) style.current.textContent = css
    }
    write(keep)
    if (!active || !window.matchMedia(HOVER).matches) return
    const onMove = (event: Event) => {
      const { tile, courts } = courtsUnder(event.target)
      if (tile === null) write(keep + tilesRule(courts, colors))
      else write(preview ? keep + courtRule(tile, colors) : keep)
    }
    document.addEventListener('pointerover', onMove)
    document.addEventListener('focusin', onMove)
    return () => {
      document.removeEventListener('pointerover', onMove)
      document.removeEventListener('focusin', onMove)
    }
  }, [active, keep, preview, colors])

  return style
}
