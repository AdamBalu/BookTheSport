import { useTranslation } from 'react-i18next'

import { useMe } from 'src/auth/useMe'
import { CalendarIcon, SettingsIcon, TicketIcon, UserIcon, WalletIcon } from 'src/components/icons/icons'

import { BOOK_ROUTE, MY_BOOKINGS_ROUTE, PROFILE_ROUTE, STAFF_HOME_ROUTE, WALLET_ROUTE } from './routes'

// The one list behind the phone's tab bar, the desktop's top bar and its side navigation. Staff get their way back to
// the staff shell, and the customer sections only when they have a profile here (never customer onboarding).
export const useCustomerNavItems = () => {
  const { t } = useTranslation()
  const me = useMe().data
  const isStaff = (me?.staff ?? null) !== null
  return [
    { to: BOOK_ROUTE, icon: <CalendarIcon />, label: t('nav.book') },
    ...(!isStaff || me?.profile
      ? [
          { to: MY_BOOKINGS_ROUTE, icon: <TicketIcon />, label: t('nav.myBookings'), tab: t('nav.myBookingsTab') },
          { to: WALLET_ROUTE, icon: <WalletIcon />, label: t('nav.wallet') },
          { to: PROFILE_ROUTE, icon: <UserIcon />, label: t('nav.profile') },
        ]
      : []),
    ...(isStaff ? [{ to: STAFF_HOME_ROUTE, icon: <SettingsIcon />, label: t('nav.admin') }] : []),
  ]
}

export type CustomerNavItem = ReturnType<typeof useCustomerNavItems>[number]
