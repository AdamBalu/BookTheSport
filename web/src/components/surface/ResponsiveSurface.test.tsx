import { useState } from 'react'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { renderWithProviders } from 'src/test/render'
import { mockViewport } from 'src/test/viewport'

import { ResponsiveSurface } from './ResponsiveSurface'

const renderSurface = (onClose = vi.fn()) => {
  const anchor = document.createElement('button')
  document.body.append(anchor)
  renderWithProviders(
    <ResponsiveSurface open anchorEl={anchor} onClose={onClose} title="Choose a court" subtitle="Saturday 1 Nov">
      <p>Court 3</p>
    </ResponsiveSurface>,
  )
}

describe('ResponsiveSurface', () => {
  it('opens as a popover from the sm breakpoint on', () => {
    mockViewport('desktop')
    renderSurface()

    expect(screen.getByRole('dialog', { name: 'Choose a court' })).toHaveTextContent('Court 3')
    expect(screen.queryByRole('heading', { name: 'Choose a court' })).not.toBeInTheDocument()
    expect(screen.queryByText('Saturday 1 Nov')).not.toBeInTheDocument()
  })

  it('opens as a bottom sheet with title, subtitle and close on a phone', async () => {
    mockViewport('phone')
    const onClose = vi.fn()
    renderSurface(onClose)

    expect(screen.getByRole('dialog', { name: 'Choose a court' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Choose a court' })).toBeInTheDocument()
    expect(screen.getByText('Saturday 1 Nov')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('keeps a field popover as wide as its field while it fades out', async () => {
    mockViewport('desktop')
    const anchor = document.createElement('button')
    Object.defineProperty(anchor, 'offsetWidth', { value: 328 })
    document.body.append(anchor)
    const Harness = () => {
      const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(anchor)
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setAnchorEl(null)
            }}
          >
            Away
          </button>
          <ResponsiveSurface
            open={anchorEl !== null}
            anchorEl={anchorEl}
            onClose={() => {
              setAnchorEl(null)
            }}
            title="Slot"
            matchAnchorWidth
            inset
          >
            <p>Date</p>
          </ResponsiveSurface>
        </>
      )
    }
    renderWithProviders(<Harness />)
    expect(screen.getByRole('dialog', { name: 'Slot' })).toHaveStyle({ width: '328px' })

    await userEvent.setup().keyboard('{Escape}')

    const closing = screen.getByText('Date').closest('.MuiPopover-paper')
    expect(closing).toHaveStyle({ width: '328px' })
  })
})
