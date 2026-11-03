import { useTranslation } from 'react-i18next'

import { useWalletGetWallet } from 'src/api/endpoints/credit/credit'
import { useMe } from 'src/auth/useMe'
import { useCentreModules } from 'src/centre/useCentre'
import { BookingsIcon, CalendarIcon, SettingsIcon, TicketIcon, UserIcon, WalletIcon } from 'src/components/icons/icons'

import { BOOK_ROUTE, MY_BOOKINGS_ROUTE, PASSES_ROUTE, PROFILE_ROUTE, STAFF_HOME_ROUTE, WALLET_ROUTE } from './routes'

// The one list behind the phone's tab bar, and the desktop's top bar. Staff get their way back to
// the staff shell, and the customer sections only when they have a profile here (never customer onboarding).
// It follows the centre's modules (design §9.3). With Kredit off only a debt left from a booking needs the wallet read.
export const useCustomerNavItems = () => {
  const { t } = useTranslation()
  const me = useMe().data
  const { reservations, credit, passes, vouchers } = useCentreModules()
  const profile = me?.profile ?? null
  const isStaff = (me?.staff ?? null) !== null
  const wallet = useWalletGetWallet({
    query: { enabled: reservations && !credit && profile !== null, retry: false },
  })
  const showsWallet = credit || (reservations && (wallet.data?.debtMinor ?? 0) > 0)
  return [
    ...(reservations ? [{ to: BOOK_ROUTE, icon: <CalendarIcon />, label: t('nav.book') }] : []),
    ...(!isStaff || profile
      ? [
          ...(reservations
            ? [
                {
                  to: MY_BOOKINGS_ROUTE,
                  icon: <BookingsIcon />,
                  label: t('nav.myBookings'),
                  tab: t('nav.myBookingsTab'),
                },
              ]
            : []),
          ...(showsWallet ? [{ to: WALLET_ROUTE, icon: <WalletIcon />, label: t('nav.wallet') }] : []),
          ...(!credit && (passes || vouchers)
            ? [{ to: PASSES_ROUTE, icon: <TicketIcon />, label: t('nav.passes') }]
            : []),
          { to: PROFILE_ROUTE, icon: <UserIcon />, label: t('nav.profile') },
        ]
      : []),
    ...(isStaff ? [{ to: STAFF_HOME_ROUTE, icon: <SettingsIcon />, label: t('nav.admin') }] : []),
  ]
}
