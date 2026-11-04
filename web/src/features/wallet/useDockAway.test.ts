import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

import { useDockAway } from './useDockAway'

const PAGE = 3000
const VIEW = 800

const scrollTo = (y: number) => {
  act(() => {
    Object.defineProperty(window, 'scrollY', { configurable: true, value: y })
    window.dispatchEvent(new Event('scroll'))
  })
}

describe('useDockAway', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
      run(0)
      // Runs at once, so no frame is left pending.
      return 0
    })
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: PAGE })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: VIEW })
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 })
  })
  afterEach(() => vi.unstubAllGlobals())

  // The amounts block has scrolled above the viewport.
  const amountsAbove = { current: { getBoundingClientRect: () => ({ bottom: -10 }) } as HTMLElement }

  it('steps away on the way down past the amounts and stays away at the end of the page', () => {
    const { result } = renderHook(() => useDockAway(amountsAbove, true))
    scrollTo(600)
    expect(result.current).toBe(true)
    scrollTo(PAGE - VIEW)
    expect(result.current).toBe(true)
  })

  it('comes back on the way up', () => {
    const { result } = renderHook(() => useDockAway(amountsAbove, true))
    scrollTo(1200)
    expect(result.current).toBe(true)
    scrollTo(900)
    expect(result.current).toBe(false)
  })

  it('stays while the amounts are still on screen', () => {
    const amountsOnScreen = { current: { getBoundingClientRect: () => ({ bottom: 200 }) } as HTMLElement }
    const { result } = renderHook(() => useDockAway(amountsOnScreen, true))
    scrollTo(600)
    expect(result.current).toBe(false)
  })
})
