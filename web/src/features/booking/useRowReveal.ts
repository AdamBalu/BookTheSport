import { type RefObject, useLayoutEffect, useRef } from 'react'

import { motion, reducedMotionQuery } from 'src/app/motion'

const heightOf = (element: Element | null | undefined) => (element instanceof HTMLElement ? element.offsetHeight : 0)

// A time row's courts opening under its count button or closing: the row eases to the content's height (a chip's check can
// wrap it too, hence `contentKey`) and the courts fade in. Nothing runs on mount, on a day's new data, or when the map's
// picks change (`picksKey`), which change every row at once. The returned function moves focus at the next swap: to the
// first usable chip when the row opens, to the count button when it closes.
export const useRowReveal = (
  slot: RefObject<HTMLElement | null>,
  revealed: boolean,
  contentKey: string,
  picksKey: string,
) => {
  const wasRevealed = useRef(revealed)
  const openHeight = useRef(0)
  const easing = useRef<Animation | null>(null)
  const focusPending = useRef(false)
  const lastPicks = useRef(picksKey)

  useLayoutEffect(() => {
    if (lastPicks.current !== picksKey) {
      lastPicks.current = picksKey
      wasRevealed.current = revealed
      openHeight.current = 0
      return
    }
    const box = slot.current
    const content = box?.firstElementChild
    if (!box || !(content instanceof HTMLElement)) return
    const swapped = wasRevealed.current !== revealed
    wasRevealed.current = revealed
    if (!swapped && !revealed) return

    const to = content.offsetHeight
    const from = easing.current
      ? box.offsetHeight
      : swapped && revealed
        ? heightOf(content.firstElementChild)
        : openHeight.current || to
    openHeight.current = revealed ? to : 0
    const reduced = window.matchMedia(reducedMotionQuery).matches

    if (swapped) {
      if (revealed)
        content.lastElementChild?.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: reduced ? motion.state / 2 : motion.state,
          easing: motion.ease,
        })
      if (focusPending.current) {
        focusPending.current = false
        const target = content.querySelector(revealed ? 'button[aria-pressed]:enabled' : 'button[aria-expanded]')
        if (target instanceof HTMLElement) target.focus()
      }
    }

    if (from === to || reduced) return
    easing.current?.cancel()
    box.style.overflow = 'hidden'
    const animation = box.animate([{ height: `${String(from)}px` }, { height: `${String(to)}px` }], {
      duration: motion.state,
      easing: motion.ease,
    })
    easing.current = animation
    animation.onfinish = () => {
      easing.current = null
      box.style.overflow = ''
    }
  }, [slot, revealed, contentKey, picksKey])

  return () => {
    focusPending.current = true
  }
}
