import { useLocation, useNavigate } from 'react-router'

import { useCustomerCardGet } from 'src/api/endpoints/customer-desk/customer-desk'

import { pickedFromCard } from './new/newBooking.model'

const pickIdOf = (state: unknown) =>
  typeof state === 'object' && state !== null && 'pickCustomerId' in state && typeof state.pickCustomerId === 'string'
    ? state.pickCustomerId
    : null

// The customer the card's "Nová rezervace" preselected (§7.3, G-R26): it travels in the router state, never in the URL.
// They stay picked across days and sports, also when a dialog opened with them is cancelled, so another slot can be
// chosen; a created booking or "Zrušit" ends it.
export const usePickCustomer = () => {
  const location = useLocation() as { search: string; state: unknown }
  const navigate = useNavigate()
  const id = pickIdOf(location.state)
  const card = useCustomerCardGet(id ?? '', { query: { enabled: id !== null, refetchOnWindowFocus: false } })
  return {
    picked: id !== null && card.data ? pickedFromCard(card.data) : undefined,
    clear: () => {
      void navigate({ search: location.search }, { replace: true, state: null })
    },
  }
}
