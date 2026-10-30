import { userEvent } from '@testing-library/user-event'

import { RequireStaff } from 'src/auth/RequireStaff'
import { PriceListsView } from 'src/features/price-lists/PriceListsView'

import { catalogueStore } from './mocks/catalogue.mock'
import { clenove, groupsStore, studenti, vsichni, vsLiga } from './mocks/customerGroups.mock'
import { meHandler, staffMe } from './mocks/me.mock'
import { priceListsStore } from './mocks/priceLists.mock'
import { renderWithProviders } from './render'
import { server } from './server'
import { mockViewport } from './viewport'

// Friday 30. 10. 2026 in Prague, on a desktop with reduced motion (the preview figure does not glide): only Date is
// frozen.
export const setUpPriceListsSuite = () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-30T10:00:00.000Z') })
    mockViewport('desktop', { reducedMotion: true })
  })
  afterEach(() => {
    vi.useRealTimers()
  })
}

// The routed page as a role sees it, on the catalogue, customer-group and price-list scenario handlers.
export const renderPriceLists = (store = priceListsStore(), role: 'centre_admin' | 'reception' = 'centre_admin') => {
  server.use(
    meHandler(() => staffMe(role)),
    ...store.handlers,
    ...catalogueStore().handlers,
    ...groupsStore([vsichni, studenti, clenove, vsLiga]).handlers,
  )
  const user = userEvent.setup()
  renderWithProviders(
    <RequireStaff minRole="centre_admin">
      <PriceListsView />
    </RequireStaff>,
  )
  return { user, store }
}
