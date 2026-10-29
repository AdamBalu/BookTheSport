import { screen, userEvent } from '@testing-library/react-native'

import { Role } from 'src/auth/role.enum'
import { createItemFailsHandler, createItemHandler } from 'src/test/mocks/demo.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { DemoFormDialog } from './DemoFormDialog'

const renderDialog = async () => {
  const onDismiss = jest.fn()
  const user = userEvent.setup()
  await renderWithProviders(<DemoFormDialog visible onDismiss={onDismiss} />, { roles: [Role.ProductsAdmin] })
  const submit = async (name = '') => {
    if (name) await user.type(screen.getByTestId('demo.form.nameInput'), name)
    await user.press(screen.getByTestId('demo.form.saveButton'))
  }
  return { onDismiss, submit }
}

describe('DemoFormDialog', () => {
  it('shows the validation error on an empty submit', async () => {
    const { submit, onDismiss } = await renderDialog()

    await submit()

    expect(await screen.findByText('This field is required.')).toBeOnTheScreen()
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('creates the item, confirms and closes', async () => {
    let body: unknown
    server.use(
      createItemHandler((received) => {
        body = received
      }),
    )
    const { submit, onDismiss } = await renderDialog()

    await submit('Padel court 1')

    expect(await screen.findByText('Item created.')).toBeOnTheScreen()
    expect(body).toEqual({ name: 'Padel court 1' })
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('surfaces a server error as the error snackbar', async () => {
    server.use(createItemFailsHandler())
    const { submit, onDismiss } = await renderDialog()

    await submit('Padel court 1')

    expect(await screen.findByText('Saving failed. Try again.')).toBeOnTheScreen()
    expect(onDismiss).not.toHaveBeenCalled()
  })
})
