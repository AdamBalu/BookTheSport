import { useState } from 'react'
import { act, fireEvent, screen } from '@testing-library/react'

import { motion } from 'src/app/motion'
import { renderWithProviders } from 'src/test/render'

import { FullPageSpinner } from './FullPageSpinner'

const advance = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

const Loading = () => {
  const [loading, setLoading] = useState(true)
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setLoading(false)
        }}
      >
        Done
      </button>
      <FullPageSpinner loading={loading}>Content</FullPageSpinner>
    </>
  )
}

const finishLoading = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
}

describe('FullPageSpinner', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('appears only after the loader delay', () => {
    renderWithProviders(<FullPageSpinner />)

    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    advance(motion.loaderDelay)
    expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeInTheDocument()
  })

  it('never flashes for a load shorter than the delay', () => {
    renderWithProviders(<Loading />)
    advance(motion.loaderDelay - 1)
    finishLoading()

    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.getByText('Content')).toBeInTheDocument()
  })

  it('stays at least the minimum once shown', () => {
    renderWithProviders(<Loading />)
    advance(motion.loaderDelay)
    finishLoading()

    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    advance(motion.loaderMin)
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.getByText('Content')).toBeInTheDocument()
  })
})
