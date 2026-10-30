import { screen } from '@testing-library/react'

import type { userEvent } from '@testing-library/user-event'

// Opens a table row's ⋯ menu ("More actions: <row>") and answers the menu.
export const openRowMenu = async (user: ReturnType<typeof userEvent.setup>, rowName: string) => {
  await user.click(await screen.findByRole('button', { name: `More actions: ${rowName}` }))
  return screen.getByRole('menu')
}
