import { render } from '@testing-library/react'

import { tokens } from 'src/app/tokens'
import { CurrentCentreContext } from 'src/centre/useCentre'

import { Loader } from './Loader'

import type { CentreContextDto } from 'src/api/model'

const centre = { id: 'centre-1' } as CentreContextDto

const svg = (container: HTMLElement) => container.querySelector('svg')

describe('Loader', () => {
  it('gets the dots while no centre is known', () => {
    const { container } = render(<Loader />)

    expect(svg(container)).toHaveAttribute('data-loader', 'dots')
    expect(container.querySelectorAll('circle')).toHaveLength(3)
  })

  it('rallies at a known centre, with two rackets and one ball', () => {
    const { container } = render(
      <CurrentCentreContext value={centre}>
        <Loader />
      </CurrentCentreContext>,
    )

    expect(svg(container)).toHaveAttribute('data-loader', 'rally')
    expect(container.querySelectorAll('path')).toHaveLength(2)
    expect(container.querySelectorAll('clipPath')).toHaveLength(1)
  })

  it.each([
    ['page', 18],
    ['button', 8],
    ['buttonSmall', 8],
  ] as const)('draws %s at its own size, with its own strings', (size, strings) => {
    const { container } = render(
      <CurrentCentreContext value={centre}>
        <Loader size={size} />
      </CurrentCentreContext>,
    )

    expect(svg(container)).toHaveAttribute('width', String(tokens.loader[size].width))
    expect(svg(container)).toHaveAttribute('height', String(tokens.loader[size].height))
    expect(container.querySelectorAll('line')).toHaveLength(strings)
  })

  it('is decorative: its owner carries the status', () => {
    const { container } = render(<Loader />)

    expect(svg(container)).toHaveAttribute('aria-hidden', 'true')
  })
})
