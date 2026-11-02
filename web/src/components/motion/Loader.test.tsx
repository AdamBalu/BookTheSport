import { render } from '@testing-library/react'

import { tokens } from 'src/app/tokens'
import { CurrentCentreContext } from 'src/centre/useCentre'
import { server } from 'src/test/server'

import { Loader } from './Loader'

import type { CentreContextDto } from 'src/api/model'

const centre = { id: 'centre-1', offers: { racketSport: true } } as CentreContextDto
const noRacket = { id: 'centre-2', offers: { racketSport: false } } as CentreContextDto

const svg = (container: HTMLElement) => container.querySelector('svg')

describe('Loader', () => {
  it('gets the dots while no centre is known', () => {
    const { container } = render(<Loader />)

    expect(svg(container)).toHaveAttribute('data-loader', 'dots')
    expect(container.querySelectorAll('circle')).toHaveLength(3)
  })

  it('gets the dots at a centre with no racket sport', () => {
    const { container } = render(
      <CurrentCentreContext value={noRacket}>
        <Loader />
      </CurrentCentreContext>,
    )

    expect(svg(container)).toHaveAttribute('data-loader', 'dots')
    expect(container.querySelectorAll('circle')).toHaveLength(3)
  })

  it('picks the loader with no request, from the boot script alone', async () => {
    const requests: string[] = []
    const onRequest = ({ request }: { request: Request }) => {
      requests.push(request.url)
    }
    server.events.on('request:start', onRequest)
    render(
      <CurrentCentreContext value={centre}>
        <Loader />
      </CurrentCentreContext>,
    )
    await new Promise((settle) => setTimeout(settle))
    server.events.removeListener('request:start', onRequest)

    expect(requests).toEqual([])
  })

  it('rallies at a centre with a racket sport, with two rackets and one ball', () => {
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
