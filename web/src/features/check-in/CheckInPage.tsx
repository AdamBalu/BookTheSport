import { useCentreModules } from 'src/centre/useCentre'

import { CheckInView } from './CheckInView'
import { EntryDeskView } from './entries/EntryDeskView'

// With Rezervace off there is no booking to check in: the same route is the desk for entries (design §9.6).
export const CheckInPage = () => (useCentreModules().reservations ? <CheckInView /> : <EntryDeskView />)
