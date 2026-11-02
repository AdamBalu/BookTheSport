import { type MouseEvent, type ReactNode, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { Portal } from '@mui/material'

import { motion } from 'src/app/motion'
import { mockupTokens, tokens } from 'src/app/tokens'

import { RailGrowContext, type RailGrowItem } from './railGrow.context'
import { GrownButton, GrownIcon, GrownLabel, GrownLink, GrownShape } from './RailGrow.styles'

type Target = { anchor: HTMLElement; item: RailGrowItem }

const RAIL_SCROLL = '[data-rail-scroll]'
const { minTarget } = tokens.space

// The focus stays on the rail's own item, which carries the name.
const keepFocus = (event: MouseEvent) => {
  event.preventDefault()
}

// The item's box, at least a target tall: the icon stays exactly where the rail draws it.
const placement = ({ anchor, item }: Target) => {
  const box = anchor.getBoundingClientRect()
  const grow = Math.max(0, (minTarget - box.height) / 2)
  const iconWidth = item.iconWidth ?? mockupTokens.space.icon
  return {
    top: box.top - grow,
    left: box.left - grow,
    height: box.height + grow * 2,
    minWidth: box.width + grow * 2,
    paddingLeft: grow + (box.width - iconWidth) / 2,
  }
}

const outOfView = (anchor: HTMLElement) => {
  const box = anchor.closest(RAIL_SCROLL)?.getBoundingClientRect()
  if (!box) return false
  const { top, bottom } = anchor.getBoundingClientRect()
  return bottom < box.top || top > box.bottom
}

// The collapsed sidebar's items grow to the right on hover or keyboard focus, one at a time, as if the sidebar were
// expanded for that item alone. Drawn once, outside the scrolling rail, so nothing clips it, and aria-hidden, as the
// item under it keeps the name and the focus. A short wait on leaving carries the pointer across the gap between items.
export const RailGrow = ({ enabled, children }: { enabled: boolean; children: ReactNode }) => {
  const [hovered, setHovered] = useState<Target | null>(null)
  const [focused, setFocused] = useState<Target | null>(null)
  const [, remeasure] = useReducer((count: number) => count + 1, 0)
  const shown = enabled ? (hovered ?? focused) : null
  const overlay = useRef<HTMLDivElement>(null)
  const closing = useRef<number | undefined>(undefined)

  const api = useMemo(
    () => ({
      enter: (anchor: HTMLElement, item: RailGrowItem) => {
        window.clearTimeout(closing.current)
        setHovered({ anchor, item })
      },
      leave: (towards: EventTarget | null) => {
        window.clearTimeout(closing.current)
        if (towards instanceof Node && overlay.current?.contains(towards)) return
        closing.current = window.setTimeout(() => {
          setHovered(null)
        }, motion.trackOut)
      },
      focus: (anchor: HTMLElement, item: RailGrowItem) => {
        setFocused({ anchor, item })
      },
      blur: () => {
        setFocused(null)
      },
    }),
    [],
  )

  if (!enabled && (hovered !== null || focused !== null)) {
    setHovered(null)
    setFocused(null)
  }

  const anchor = shown?.anchor
  useEffect(() => {
    if (!anchor) return undefined
    const scroller = anchor.closest(RAIL_SCROLL)
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setHovered(null)
      setFocused(null)
    }
    // The page behind stays put: a wheel over the grown item scrolls the rail it belongs to.
    const forwardWheel = (event: WheelEvent) => {
      event.preventDefault()
      if (scroller) scroller.scrollTop += event.deltaY
    }
    const grown = overlay.current
    grown?.addEventListener('wheel', forwardWheel, { passive: false })
    window.addEventListener('scroll', remeasure, { capture: true, passive: true })
    window.addEventListener('resize', remeasure)
    window.addEventListener('keydown', dismiss)
    return () => {
      grown?.removeEventListener('wheel', forwardWheel)
      window.removeEventListener('scroll', remeasure, { capture: true })
      window.removeEventListener('resize', remeasure)
      window.removeEventListener('keydown', dismiss)
    }
  }, [anchor])
  useEffect(
    () => () => {
      window.clearTimeout(closing.current)
    },
    [],
  )

  const action = shown && {
    tabIndex: -1,
    onMouseDown: keepFocus,
    onPointerEnter: () => {
      window.clearTimeout(closing.current)
    },
    onPointerLeave: (event: { relatedTarget: EventTarget | null }) => {
      const towards = event.relatedTarget
      if (!(towards instanceof Node && anchor?.contains(towards))) api.leave(towards)
    },
  }
  return (
    <RailGrowContext.Provider value={enabled ? api : null}>
      {children}
      {shown && action && !outOfView(shown.anchor) && (
        <Portal>
          <GrownShape
            ref={overlay}
            aria-hidden
            style={placement(shown)}
            muted={shown.item.muted}
            data-focus={hovered === null}
          >
            <GrownIcon>{shown.item.icon}</GrownIcon>
            <GrownLabel>
              {shown.item.to === undefined ? (
                <GrownButton {...action} onClick={shown.item.onClick}>
                  {shown.item.label}
                </GrownButton>
              ) : (
                <GrownLink {...action} to={shown.item.to}>
                  {shown.item.label}
                </GrownLink>
              )}
            </GrownLabel>
          </GrownShape>
        </Portal>
      )}
    </RailGrowContext.Provider>
  )
}
