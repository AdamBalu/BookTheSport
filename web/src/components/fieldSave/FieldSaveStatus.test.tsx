import { useState } from 'react'
import { act, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { renderWithProviders } from 'src/test/render'

import { FieldSaveStatus } from './FieldSaveStatus'

import type { FieldSaveState } from './fieldSave'

const renderStatus = (status: FieldSaveState, onAction = vi.fn()) => {
  const user = userEvent.setup()
  renderWithProviders(<FieldSaveStatus status={status} onAction={onAction} />)
  return { user, onAction }
}

describe('FieldSaveStatus', () => {
  it('is empty and inert at rest', () => {
    renderStatus({ state: 'idle' })
    expect(screen.getByRole('status')).toHaveTextContent('')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('takes no space from its row, in every place', () => {
    const places = ['beside', 'label', 'cell', 'after', 'title'] as const
    renderWithProviders(
      <>
        {places.map((place) => (
          <FieldSaveStatus key={place} status={{ state: 'saving' }} place={place} />
        ))}
      </>,
    )
    for (const status of screen.getAllByRole('status')) {
      expect(status.parentElement).toHaveStyle({ position: 'absolute', pointerEvents: 'none' })
    }
  })

  it('reads the saving state to screen readers', () => {
    renderStatus({ state: 'saving' })
    expect(screen.getByRole('status')).toHaveTextContent('Saving…')
  })

  it('reads the saved state in the success colour', () => {
    renderStatus({ state: 'saved' })
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Saved')
    expect(status.parentElement).toHaveStyle({ color: 'var(--mui-palette-success-main)' })
  })

  it('makes an error an X with the message and the click hint in its tooltip', async () => {
    const { user, onAction } = renderStatus({
      state: 'error',
      error: { message: 'A rule that is on needs a deposit above zero.', action: 'fix' },
    })

    const fix = screen.getByRole('button', { name: 'Fix the value' })
    expect(fix.parentElement).toHaveStyle({ color: 'var(--mui-palette-error-main)' })
    expect(screen.getByRole('status')).toHaveTextContent('A rule that is on needs a deposit above zero.')
    await user.hover(fix)
    const tooltip = await screen.findByRole('tooltip')
    expect(tooltip).toHaveTextContent('A rule that is on needs a deposit above zero.')
    expect(tooltip).toHaveTextContent('Click to go back to the field.')

    await user.click(fix)
    expect(onAction).toHaveBeenCalledTimes(1)
  })

  describe('when the X goes away', () => {
    const ERROR: FieldSaveState = { state: 'error', error: { message: 'Enter 0 to 168 hours.', action: 'fix' } }

    // The slot with the error, and how to take the error away, inside the one provider tree.
    const statusWithError = () => {
      let clear: () => void = vi.fn()
      const Status = () => {
        const [status, setStatus] = useState<FieldSaveState>(ERROR)
        clear = () => {
          setStatus({ state: 'idle' })
        }
        return <FieldSaveStatus status={status} />
      }
      return {
        Status,
        clearError: () => {
          act(() => {
            clear()
          })
        },
      }
    }

    it('moves focus from the focused X to the next control', () => {
      const { Status, clearError } = statusWithError()
      renderWithProviders(
        <>
          <input aria-label="Field" />
          <Status />
          <button type="button">Next</button>
        </>,
      )
      screen.getByRole('button', { name: 'Fix the value' }).focus()

      clearError()

      expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus()
    })

    it('goes back to the field when nothing follows', () => {
      const { Status, clearError } = statusWithError()
      renderWithProviders(
        <>
          <input aria-label="Field" />
          <Status />
        </>,
      )
      screen.getByRole('button', { name: 'Fix the value' }).focus()

      clearError()

      expect(screen.getByRole('textbox', { name: 'Field' })).toHaveFocus()
    })

    it('stays inside an open dialog', () => {
      const { Status, clearError } = statusWithError()
      renderWithProviders(
        <>
          <div role="dialog">
            <input aria-label="Field" />
            <Status />
          </div>
          <button type="button">Behind the dialog</button>
        </>,
      )
      screen.getByRole('button', { name: 'Fix the value' }).focus()

      clearError()

      expect(screen.getByRole('textbox', { name: 'Field' })).toHaveFocus()
    })

    it('passes focus on when a Tab lands on the button after the error has gone', () => {
      const { container } = renderWithProviders(
        <>
          <FieldSaveStatus status={{ state: 'idle' }} />
          <button type="button">Next</button>
        </>,
      )

      container.querySelector<HTMLElement>('button[aria-hidden="true"]')?.focus()

      expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus()
    })

    it('takes no focus from anywhere else', () => {
      const { Status, clearError } = statusWithError()
      renderWithProviders(
        <>
          <input aria-label="Field" />
          <Status />
          <button type="button">Next</button>
        </>,
      )
      screen.getByRole('textbox', { name: 'Field' }).focus()

      clearError()

      expect(screen.getByRole('textbox', { name: 'Field' })).toHaveFocus()
    })
  })

  it('names the retry action', () => {
    renderStatus({ state: 'error', error: { message: 'Saving failed. Please try again.', action: 'retry' } })
    expect(screen.getByRole('button', { name: 'Try saving again' })).toBeInTheDocument()
  })

  it('names the reload of a concurrent change', () => {
    renderStatus({ state: 'error', error: { message: 'Someone else changed it.', action: 'reload' } })
    expect(screen.getByRole('button', { name: 'Reload the page' })).toBeInTheDocument()
  })
})
