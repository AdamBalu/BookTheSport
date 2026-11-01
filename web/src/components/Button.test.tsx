import { useState } from 'react'
import { act, fireEvent, screen } from '@testing-library/react'

import { motion } from 'src/app/motion'
import { renderWithProviders } from 'src/test/render'

import { Button } from './Button'

const advance = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

const loader = () => document.querySelector('[data-busy-loader]')

const Answered = ({ onClick }: { onClick?: () => void }) => {
  const [waiting, setWaiting] = useState(true)
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setWaiting(false)
        }}
      >
        Answer
      </button>
      <Button loading={waiting} onClick={onClick}>
        Continue
      </Button>
    </>
  )
}

const answer = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Answer' }))
}

describe('Button while it waits', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('blocks a second click from the first moment, keeps its name and is not disabled', () => {
    const onClick = vi.fn()
    renderWithProviders(
      <Button loading onClick={onClick}>
        Continue
      </Button>,
    )

    const button = screen.getByRole('button', { name: 'Continue' })
    fireEvent.click(button)

    expect(onClick).not.toHaveBeenCalled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(button).toBeEnabled()
  })

  it('does not submit its form while it waits', () => {
    const onSubmit = vi.fn((event: React.SubmitEvent) => {
      event.preventDefault()
    })
    renderWithProviders(
      <form onSubmit={onSubmit}>
        <Button type="submit" loading>
          Save
        </Button>
      </form>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('shows the loader only after the delay, so a quick answer never flashes it', () => {
    renderWithProviders(<Answered />)

    advance(motion.buttonLoaderDelay - 1)
    expect(loader()).toBeNull()
    answer()
    advance(motion.loaderMin)

    expect(loader()).toBeNull()
    expect(screen.getByRole('button', { name: 'Continue' })).not.toHaveAttribute('data-busy')
  })

  it('keeps the loader its minimum once shown, while a click already acts again', () => {
    const onClick = vi.fn()
    renderWithProviders(<Answered onClick={onClick} />)
    advance(motion.buttonLoaderDelay)
    expect(loader()).not.toBeNull()

    answer()
    expect(loader()).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(onClick).toHaveBeenCalledOnce()

    advance(motion.loaderMin)
    expect(loader()).toBeNull()
  })

  it('stays the same button when its caller also disables it while waiting', () => {
    renderWithProviders(
      <Button loading disabled>
        Continue
      </Button>,
    )

    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled()
  })

  it('still disables when it is not waiting', () => {
    renderWithProviders(<Button disabled>Continue</Button>)

    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()
  })
})
