import { useState } from 'react'
import { act, fireEvent, screen } from '@testing-library/react'

import { renderWithProviders } from 'src/test/render'
import { mockViewport } from 'src/test/viewport'

import { NumberGlide } from './NumberGlide'

const format = (value: number) => `${String(value)} Kč`

const Price = () => {
  const [value, setValue] = useState(300)
  return (
    <>
      <p>
        <NumberGlide value={value} format={format} />
      </p>
      <button
        onClick={() => {
          setValue(220)
        }}
      >
        Change
      </button>
    </>
  )
}

const shownAmount = () => Number(/\d+/.exec(screen.getByRole('paragraph').textContent)?.[0])

describe('NumberGlide', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('glides on arrival from `from`', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    mockViewport('desktop')
    renderWithProviders(<NumberGlide value={400} from={300} format={(value) => `${String(value)} Kč`} />)
    expect(screen.getByText('300 Kč')).toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(screen.getByText('400 Kč')).toBeInTheDocument()
  })

  it('counts to the new value over the enter duration', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    mockViewport('desktop')
    renderWithProviders(<Price />)
    expect(screen.getByText('300 Kč')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    await act(() => vi.advanceTimersByTimeAsync(100))
    expect(shownAmount()).toBeLessThan(300)
    expect(shownAmount()).toBeGreaterThan(220)

    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(screen.getByText('220 Kč')).toBeInTheDocument()
  })

  it('jumps under reduced motion', () => {
    mockViewport('desktop', { reducedMotion: true })
    renderWithProviders(<Price />)
    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    expect(screen.getByText('220 Kč')).toBeInTheDocument()
  })
})
