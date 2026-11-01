import { act, render, screen } from '@testing-library/react'

import { motion } from 'src/app/motion'

import { LateSkeleton } from './LateSkeleton'
import { useSkeletonHold } from './useSkeletonHold'

const advance = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

const Branch = ({ loading }: { loading: boolean }) => {
  const holding = useSkeletonHold(loading)
  return holding ? (
    <LateSkeleton>
      <p>Skeleton</p>
    </LateSkeleton>
  ) : (
    <p>Content</p>
  )
}

describe('useSkeletonHold', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('lets an answer before the delay through at once, with the skeleton never shown', () => {
    const { rerender } = render(<Branch loading />)
    expect(screen.getByText('Skeleton')).not.toBeVisible()
    advance(motion.skeletonDelay - 1)
    rerender(<Branch loading={false} />)

    expect(screen.getByText('Content')).toBeVisible()
  })

  it('holds a skeleton that has shown for its minimum, so an answer just after the delay cannot flash it', () => {
    const { rerender } = render(<Branch loading />)
    advance(motion.skeletonDelay)
    expect(screen.getByText('Skeleton')).toBeVisible()
    rerender(<Branch loading={false} />)

    advance(motion.skeletonMin - 1)
    expect(screen.getByText('Skeleton')).toBeVisible()
    advance(1)
    expect(screen.getByText('Content')).toBeVisible()
  })

  it('keeps the skeleton inside a line of text in a span', () => {
    render(
      <p>
        <LateSkeleton inline>
          <span>Bone</span>
        </LateSkeleton>
      </p>,
    )

    expect(screen.getByText('Bone').parentElement?.tagName).toBe('SPAN')
  })
})
