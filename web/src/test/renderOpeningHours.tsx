import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { RequireStaff } from 'src/auth/RequireStaff'
import { OpeningHoursView } from 'src/features/opening-hours/OpeningHoursView'

import { catalogueStore } from './mocks/catalogue.mock'
import { meHandler, staffMe } from './mocks/me.mock'
import { hoursStore } from './mocks/openingHours.mock'
import { renderWithProviders } from './render'
import { server } from './server'
import { mockViewport } from './viewport'

// Friday 30. 10. 2026, 11:00 in Prague (HOURS_TODAY in the mock), on a desktop: only Date is frozen, so the
// closure dialog's debounce still runs.
const HOURS_NOW = '2026-10-30T10:00:00.000Z'

export const setUpHoursSuite = () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(HOURS_NOW) })
    mockViewport('desktop')
  })
  afterEach(() => {
    vi.useRealTimers()
  })
}

// The routed page as a role sees it, on the hours and catalogue scenario handlers.
export const renderOpeningHours = (hours = hoursStore(), role: 'reception' | 'centre_admin' = 'centre_admin') => {
  server.use(
    ...hours.handlers,
    ...catalogueStore().handlers,
    meHandler(() => staffMe(role)),
  )
  const user = userEvent.setup()
  renderWithProviders(
    <RequireStaff minRole="centre_admin">
      <OpeningHoursView />
    </RequireStaff>,
  )
  return { user, hours }
}

export const openRow = async (user: ReturnType<typeof userEvent.setup>, card: string, row: RegExp) => {
  const region = within(await screen.findByRole('region', { name: card }))
  await user.click(region.getByRole('button', { name: row }))
}

// Text arrives as one paste, not a keystroke per character: each keystroke re-renders the dialog and restarts the
// impact debounce, which made the closure suites slow under the full run.
export const enter = async (user: ReturnType<typeof userEvent.setup>, field: HTMLElement, text: string) => {
  await user.click(field)
  await user.paste(text)
}

export const retype = async (user: ReturnType<typeof userEvent.setup>, field: HTMLElement, text: string) => {
  await user.clear(field)
  await user.paste(text)
}
