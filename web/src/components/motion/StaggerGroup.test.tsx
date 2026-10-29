import { useState } from 'react'
import { act, fireEvent, screen } from '@testing-library/react'

import { motion } from 'src/app/motion'
import { renderWithProviders } from 'src/test/render'
import { emotionCss } from 'src/test/viewport'

import { StaggerGroup } from './StaggerGroup'

const SETTLED_AFTER = motion.enter + (motion.staggerCap - 1) * motion.stagger

const items = (count: number) =>
  Array.from({ length: count }, (_, index) => <p key={index}>{`Item ${(index + 1).toString()}`}</p>)

const Growing = () => {
  const [count, setCount] = useState(2)
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setCount(count + 1)
        }}
      >
        Add
      </button>
      <StaggerGroup>{items(count)}</StaggerGroup>
    </>
  )
}

const animationOf = (text: string) => getComputedStyle(screen.getByText(text)).animation

describe('StaggerGroup', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('lets children rise in 45 ms apart, capped at eight steps', () => {
    renderWithProviders(<StaggerGroup>{items(10)}</StaggerGroup>)

    expect(animationOf('Item 1')).toContain(`${motion.enter.toString()}ms`)
    expect(animationOf('Item 2')).toContain(`${motion.stagger.toString()}ms`)
    expect(animationOf('Item 8')).toContain(`${(7 * motion.stagger).toString()}ms`)
    expect(animationOf('Item 10')).toContain(`${(7 * motion.stagger).toString()}ms`)
  })

  it('drops the rise under reduced motion: opacity only, at half duration', () => {
    renderWithProviders(<StaggerGroup>{items(2)}</StaggerGroup>)
    const css = emotionCss()
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    const fadeName = /animation:(\S+) 235ms linear/.exec(reduced)?.[1] ?? ''

    expect(fadeName).not.toBe('')
    const fadeKeyframes = new RegExp(`@keyframes ${fadeName}{[^@]*`).exec(css)?.[0] ?? ''
    expect(fadeKeyframes).toContain('opacity:0')
    expect(fadeKeyframes).not.toContain('transform')
  })

  it('plays on mount only: children added after it settled appear without animation', () => {
    renderWithProviders(<Growing />)
    act(() => {
      vi.advanceTimersByTime(SETTLED_AFTER)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))

    expect(animationOf('Item 3')).toBe('')
  })
})
