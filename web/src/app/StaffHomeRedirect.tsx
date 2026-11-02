import { Navigate } from 'react-router'

import { useCentreModules } from 'src/centre/useCentre'

import { CHECK_IN_ROUTE, CUSTOMERS_ROUTE, RECEPTION_CALENDAR_ROUTE } from './routes'

// Where the staff shell opens (G-CM8): the first desk screen this centre has. Who may be here is `RequireStaff`'s answer.
export const StaffHomeRedirect = () => {
  const { reservations, checkIn } = useCentreModules()
  const home = reservations ? RECEPTION_CALENDAR_ROUTE : checkIn ? CHECK_IN_ROUTE : CUSTOMERS_ROUTE
  return <Navigate to={home} replace />
}
