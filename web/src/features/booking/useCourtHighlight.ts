import { useEffect, useRef } from 'react'
import { useTheme } from '@mui/material/styles'

import { mockupTokens } from 'src/app/tokens'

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
  const fill = useTheme().vars.palette.accentTint
  const style = useRef<HTMLStyleElement>(null)
  const keep = picksRule(kept, fill)

  useEffect(() => {
    const write = (css: string) => {
      if (style.current && style.current.textContent !== css) style.current.textContent = css
    }
    write(keep)
    if (!active || !window.matchMedia(HOVER).matches) return
    let leaving: number | undefined
    const onMove = (event: Event) => {
      const { tile, courts } = courtsUnder(event.target)
      const css = tile === null ? keep + tilesRule(courts, fill) : preview ? keep + courtRule(tile, fill) : keep
      window.clearTimeout(leaving)
      // The gap between two tiles is no reason to fade everything out and back in: letting go waits a moment.
      if (css === keep) leaving = window.setTimeout(write, mockupTokens.courtMap.leaveGrace, keep)
      else write(css)
    }
    document.addEventListener('pointerover', onMove)
    document.addEventListener('focusin', onMove)
    return () => {
      window.clearTimeout(leaving)
      document.removeEventListener('pointerover', onMove)
      document.removeEventListener('focusin', onMove)
    }
  }, [active, keep, preview, fill])

  return style
}
