// agent-stack:sample-feature (deletable) — specs of the sample feature; replaced with the first real feature's specs.
import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { Role } from 'src/auth/role.enum'
import { createItemFailsHandler, createItemHandler } from 'src/test/mocks/demo.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { DemoFormDialog } from './DemoFormDialog'

const renderDialog = () => {
  const onClose = vi.fn()
  const user = userEvent.setup()
  renderWithProviders(<DemoFormDialog open onClose={onClose} />, { roles: [Role.ProductsAdmin] })
  const submit = async (name = '') => {
    if (name) await user.type(screen.getByRole('textbox', { name: 'Name' }), name)
    await user.click(screen.getByRole('button', { name: 'Save' }))
  }
  return { onClose, submit }
}

describe('DemoFormDialog', () => {
  it('shows the validation error on an empty submit', async () => {
    const { submit, onClose } = renderDialog()

    await submit()

    expect(await screen.findByText('This field is required.')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('creates the item, confirms and closes', async () => {
    let body: unknown
    server.use(
      createItemHandler((received) => {
        body = received
      }),
    )
    const { submit, onClose } = renderDialog()

    await submit('Squash court 3')

    expect(await screen.findByText('Item created.')).toBeInTheDocument()
    expect(body).toEqual({ name: 'Squash court 3' })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('surfaces a server error as the error toast', async () => {
    server.use(createItemFailsHandler)
    const { submit, onClose } = renderDialog()

    await submit('Squash court 3')

    expect(await screen.findByText('Saving failed. Try again.')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })
})
