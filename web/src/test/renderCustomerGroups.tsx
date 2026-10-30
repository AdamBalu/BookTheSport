import { userEvent } from '@testing-library/user-event'

import { RequireStaff } from 'src/auth/RequireStaff'
import { CustomerGroupsView } from 'src/features/customer-groups/CustomerGroupsView'

import { groupsStore } from './mocks/customerGroups.mock'
import { meHandler, staffMe } from './mocks/me.mock'
import { renderWithProviders } from './render'
import { server } from './server'
import { mockViewport } from './viewport'

// Friday 30. 10. 2026 in Prague, on a desktop: only Date is frozen.
export const setUpGroupsSuite = () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-30T10:00:00.000Z') })
    mockViewport('desktop')
  })
  afterEach(() => {
    vi.useRealTimers()
  })
}

// The routed page as a role sees it, on the customer-groups scenario handlers.
export const renderGroups = (store = groupsStore(), role: 'centre_admin' | 'reception' = 'centre_admin') => {
  server.use(
    meHandler(() => staffMe(role)),
    ...store.handlers,
  )
  const user = userEvent.setup()
  renderWithProviders(
    <RequireStaff minRole="centre_admin">
      <CustomerGroupsView />
    </RequireStaff>,
  )
  return { user, store }
}
