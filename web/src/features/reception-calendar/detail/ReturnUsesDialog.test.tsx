import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, within } from '@testing-library/react'

import { panelBooking } from 'src/test/mocks/receptionPanel.mock'
import { renderWithProviders } from 'src/test/render'
import { mockViewport } from 'src/test/viewport'

import { ReturnUsesDialog } from './ReturnUsesDialog'

const ID = 'b0000000-0000-4000-8000-000000000001'

describe('"Vrátit vstupy" (G-V11)', () => {
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('says what becomes payable: what the pass settled, with what was owed already', () => {
    const booking = panelBooking(ID, {
      payment: { state: 'partly_paid', settledMinor: 25000, outstandingMinor: 5000 },
      passUse: { passName: 'Mix 8', uses: 2, coveredMinor: 20000 },
    })
    renderWithProviders(<ReturnUsesDialog open booking={booking} onClose={vi.fn()} />)

    const inside = within(screen.getByRole('dialog'))
    expect(inside.getByText('The pass uses (2) are returned.')).toBeInTheDocument()
    expect(inside.getByText('Left to pay')).toBeInTheDocument()
    expect(inside.getByText(/CZK\s250/u)).toBeInTheDocument()
  })
})
