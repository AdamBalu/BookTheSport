import { act, render, screen } from '@testing-library/react'

import { motion, reducedMotionQuery } from 'src/app/motion'

import { LoadSwap } from './LoadSwap'

const advance = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

const swap = (loading: boolean, stale = false) => (
  <LoadSwap loading={loading} stale={stale} skeleton={<p>Skeleton</p>}>
    <p>Content</p>
  </LoadSwap>
)

const riseFrames = (animate: ReturnType<typeof vi.fn>) =>
  animate.mock.calls.filter(([frames]) => JSON.stringify(frames).includes('translateY'))

describe('LoadSwap', () => {
  const animate = vi.fn(() => ({ cancel: vi.fn() }))

  beforeEach(() => {
    vi.useFakeTimers()
    animate.mockClear()
    vi.spyOn(HTMLElement.prototype, 'animate').mockImplementation(animate as never)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('keeps the skeleton hidden at its size until the delay, then shows it', () => {
    render(swap(true))

    expect(screen.getByText('Skeleton')).not.toBeVisible()
    advance(motion.skeletonDelay - 1)
    expect(screen.getByText('Skeleton')).not.toBeVisible()
    advance(1)
    expect(screen.getByText('Skeleton')).toBeVisible()
  })

  it('never shows the skeleton for a load under the delay, and plays the page entrance', () => {
    const { rerender } = render(swap(true))
    advance(motion.skeletonDelay - 1)
    rerender(swap(false))

    expect(screen.getByText('Content')).toBeVisible()
    expect(screen.queryByText('Skeleton')).not.toBeInTheDocument()
    expect(riseFrames(animate)).toHaveLength(1)
  })

  it('holds a shown skeleton for its minimum, then crossfades with no second entrance', () => {
    const { rerender } = render(swap(true))
    advance(motion.skeletonDelay)
    rerender(swap(false))

    advance(motion.skeletonMin - 1)
    expect(screen.getByText('Skeleton')).toBeVisible()
    expect(screen.queryByText('Content')).not.toBeInTheDocument()
    advance(1)
    expect(screen.getByText('Content')).toBeVisible()
    expect(riseFrames(animate)).toHaveLength(0)
    expect(animate).toHaveBeenCalledTimes(3)
  })

  it('shows content there at mount at once, with no motion', () => {
    render(swap(false))

    expect(screen.getByText('Content')).toBeVisible()
    expect(animate).not.toHaveBeenCalled()
  })

  it('brings no skeleton back while the same data refetches in the background', () => {
    const { rerender } = render(swap(false))
    rerender(swap(false))
    advance(motion.skeletonDelay + motion.skeletonMin)

    expect(screen.getByText('Content')).toBeVisible()
    expect(screen.queryByText('Skeleton')).not.toBeInTheDocument()
  })

  it('plays no entrance on a later fast load in the same place (a filter or a tab)', () => {
    const { rerender } = render(swap(false))
    rerender(swap(true))
    advance(motion.skeletonDelay - 1)
    rerender(swap(false))

    expect(screen.getByText('Content')).toBeVisible()
    expect(animate).not.toHaveBeenCalled()
  })

  it('keeps stale content on screen until the delay, then the skeleton', () => {
    render(swap(true, true))

    expect(screen.getByText('Content')).toBeVisible()
    advance(motion.skeletonDelay)
    expect(screen.getByText('Skeleton')).toBeVisible()
    expect(screen.queryByText('Content')).not.toBeInTheDocument()
  })

  it('shows a nested skeleton at once after a parent skeleton, so no blank gap blinks', () => {
    const nested = (parent: boolean) => (
      <LoadSwap loading={parent} skeleton={<p>Parent skeleton</p>}>
        <LoadSwap loading skeleton={<p>Child skeleton</p>}>
          <p>Content</p>
        </LoadSwap>
      </LoadSwap>
    )
    const { rerender } = render(nested(true))
    advance(motion.skeletonDelay)
    rerender(nested(false))
    advance(motion.skeletonMin)
    advance(0)

    expect(screen.getByText('Child skeleton')).toBeVisible()
  })

  it('plays nothing with reduced motion: no entrance, no crossfade, the content simply there', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) => ({ matches: query === reducedMotionQuery, media: query }) as MediaQueryList,
    )
    const { rerender } = render(swap(true))
    advance(motion.skeletonDelay)
    rerender(swap(false))
    advance(motion.skeletonMin)

    expect(screen.getByText('Content')).toBeVisible()
    expect(animate).not.toHaveBeenCalled()
  })
})
