import { http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { jihCentre } from 'src/test/fixtures/centre-context'
import { voidPreviewOf } from 'src/test/mocks/holdings.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { ImportedVouchers } from './ImportedVouchers'

import type { ImportedVoucherDto } from 'src/api/model'

const API = 'http://localhost/api/reception'
const OPEN_ENDED: ImportedVoucherDto = {
  id: 'ab000000-0000-4000-8000-000000000021',
  name: 'Poukaz',
  last4: '1234',
  remainingMinor: 60000,
  validUntil: null,
}
const DATED: ImportedVoucherDto = {
  ...OPEN_ENDED,
  id: 'ab000000-0000-4000-8000-000000000022',
  last4: 'ABCD',
  validUntil: '2031-12-31',
}

const open = (held = [OPEN_ENDED, DATED]) => {
  const voided: { path: string; body: unknown }[] = []
  let current = held
  server.use(
    meHandler(() => staffMe('centre_admin')),
    http.get(`${API}/vouchers/imported`, ({ request }) => {
      const last4 = new URL(request.url).searchParams.get('last4')
      const data = current.filter((voucher) => last4 === null || voucher.last4 === last4)
      return HttpResponse.json({ data, pageSize: 20, pageNumber: 0, pageCount: 1, total: data.length })
    }),
    http.get(`${API}/vouchers/:id/void/preview`, () => HttpResponse.json(voidPreviewOf(60000, 0))),
    http.post(`${API}/vouchers/:id/void/imported`, async ({ request, params }) => {
      voided.push({ path: new URL(request.url).pathname, body: await request.json() })
      current = current.filter((voucher) => voucher.id !== params.id)
      return new HttpResponse(null, { status: 204 })
    }),
  )
  renderWithProviders(<ImportedVouchers />, { centre: jihCentre })
  return { voided, user: userEvent.setup() }
}

describe('Vouchers from the previous system (G-V15)', () => {
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('one line until opened, with who is left to end; then by the last four', async () => {
    const { user } = open()
    const line = await screen.findByRole('button', { name: 'Vouchers from the previous system (2)' })
    expect(screen.queryByText('Poukaz')).not.toBeInTheDocument()
    await user.click(line)
    expect(await screen.findAllByText('Poukaz')).toHaveLength(2)
    await user.type(screen.getByRole('textbox', { name: 'Last 4 characters of the code' }), 'ABCD')
    await waitFor(() => {
      expect(screen.getAllByText('Poukaz')).toHaveLength(1)
    })
    await user.clear(screen.getByRole('textbox', { name: 'Last 4 characters of the code' }))
    await user.type(screen.getByRole('textbox', { name: 'Last 4 characters of the code' }), 'ZZZZ')
    expect(await screen.findByText('No voucher with these characters.')).toBeInTheDocument()
  })

  it('ends one through the void dialog, and it leaves the list', async () => {
    const { voided, user } = open()
    await user.click(await screen.findByRole('button', { name: 'Vouchers from the previous system (2)' }))
    const [first] = await screen.findAllByRole('button', { name: 'More actions · Poukaz' })
    if (!first) throw new Error('A row has its menu.')
    await user.click(first)
    await user.click(await screen.findByRole('menuitem', { name: 'End with no refund' }))
    const inside = within(await screen.findByRole('dialog', { name: 'End with no refund' }))
    expect(await inside.findByText(/returns no money/)).toBeInTheDocument()
    await user.click(inside.getByRole('button', { name: /^Reason/ }))
    await user.click(await screen.findByRole('option', { name: 'Other reason' }))
    await user.click(inside.getByRole('button', { name: 'End with no refund' }))
    await waitFor(() => {
      expect(voided).toEqual([
        { path: `/api/reception/vouchers/${OPEN_ENDED.id}/void/imported`, body: { reason: 'other' } },
      ])
    })
    expect(await screen.findByRole('button', { name: 'Vouchers from the previous system (1)' })).toBeInTheDocument()
  })

  it('shows nothing with nothing to end', async () => {
    open([])
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /previous system/ })).not.toBeInTheDocument()
    })
  })

  it('never asks for them without the Refund permission', async () => {
    let asked = false
    server.use(
      meHandler(() => {
        const me = staffMe('reception')
        return { ...me, staff: me.staff && { ...me.staff, canRefund: false } }
      }),
      http.get(`${API}/vouchers/imported`, () => {
        asked = true
        return HttpResponse.json({ data: [], pageSize: 20, pageNumber: 0, pageCount: 0, total: 0 })
      }),
    )
    renderWithProviders(<ImportedVouchers />, { centre: jihCentre })
    await new Promise((resolve) => {
      setTimeout(resolve, 100)
    })
    expect(asked).toBe(false)
    expect(screen.queryByRole('button', { name: /previous system/ })).not.toBeInTheDocument()
  })
})
