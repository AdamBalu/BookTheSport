import { act, screen, userEvent } from '@testing-library/react-native'

import { Role } from 'src/auth/role.enum'
import { getOutboxEntries } from 'src/offline/outbox'
import { setOnline } from 'src/test/fakes'
import { createItemHandler } from 'src/test/mocks/demo.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { DemoView } from './DemoView'

describe('DemoView', () => {
  it('renders the seeded items', async () => {
    await renderWithProviders(<DemoView />, { roles: [Role.ProductsAdmin] })

    expect(await screen.findByText('Tennis court A')).toBeOnTheScreen()
    expect(screen.getByText('Squash court 3')).toBeOnTheScreen()
    expect(screen.getByText('Created 2026-09-01')).toBeOnTheScreen()
  })

  it('shows the create action to products admins only', async () => {
    const admin = await renderWithProviders(<DemoView />, { roles: [Role.ProductsAdmin] })
    expect(await screen.findByTestId('demo.list.addButton')).toBeOnTheScreen()
    await admin.unmount()

    await renderWithProviders(<DemoView />, { roles: [Role.User] })
    expect(await screen.findByText('Tennis court A')).toBeOnTheScreen()
    expect(screen.queryByTestId('demo.list.addButton')).not.toBeOnTheScreen()
  })

  it('queues the create in the outbox while offline and shows the pending indicator', async () => {
    const posted = jest.fn()
    server.use(createItemHandler(posted))
    const user = userEvent.setup()
    await renderWithProviders(<DemoView />, { roles: [Role.ProductsAdmin] })
    await screen.findByText('Tennis court A')
    await act(() => {
      setOnline(false)
    })

    await user.press(screen.getByTestId('demo.list.addButton'))
    await user.type(await screen.findByTestId('demo.form.nameInput'), 'Padel court 1')
    await user.press(screen.getByTestId('demo.form.saveButton'))

    expect(await screen.findByTestId('offline.pendingSync')).toHaveTextContent('1 change waiting to sync')
    expect(screen.getByText('Saved offline. It will sync when you are back online.')).toBeOnTheScreen()
    expect(getOutboxEntries()).toEqual([
      expect.objectContaining({ kind: 'demo.create', payload: { name: 'Padel court 1' }, attempts: 0 }),
    ])
    expect(posted).not.toHaveBeenCalled()
  })
})
