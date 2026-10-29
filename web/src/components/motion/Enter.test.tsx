import { screen } from '@testing-library/react'

import { motion } from 'src/app/motion'
import { renderWithProviders } from 'src/test/render'
import { emotionCss } from 'src/test/viewport'

import { Enter } from './Enter'

describe('Enter', () => {
  it('fades its surface in with an 8 px rise on the design easing', () => {
    renderWithProviders(<Enter>Panel</Enter>)

    const animation = getComputedStyle(screen.getByText('Panel')).animation
    expect(animation).toContain(`${motion.enter.toString()}ms ${motion.ease}`)
    const name = animation.split(' ')[0] ?? ''
    const keyframes = emotionCss()
      .split('@keyframes ')
      .find((block) => block.startsWith(name))
    expect(keyframes).toContain('opacity:0')
    expect(keyframes).toContain('transform:translateY(8px)')
  })
})
