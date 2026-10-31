import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'

import { useBookingRulesGet } from 'src/api/endpoints/booking-rules/booking-rules'
import { hasStaffRole } from 'src/auth/staffRole'
import { useAuthActions } from 'src/auth/useAuthActions'
import { useMe } from 'src/auth/useMe'
import { focusCustomerSearch } from 'src/components/customer-search/customerSearchShortcut'
import {
  BenefitCardIcon,
  CalendarIcon,
  ClockIcon,
  CourtIcon,
  HistoryIcon,
  ListIcon,
  PaletteIcon,
  ScanIcon,
  ShieldIcon,
  StudentIcon,
  TagIcon,
  UserIcon,
  UsersIcon,
} from 'src/components/icons/icons'
import { ShellOutlet } from 'src/components/ShellOutlet'
import { Main, Shell, Sidebar, SideNav, SideNavLink } from 'src/components/SidebarShell.styles'
import { SidebarWho } from 'src/components/SidebarWho'
import { useApplyProfileLanguage } from 'src/i18n/useApplyProfileLanguage'
import { initials } from 'src/utils/initials'
import { shortName } from 'src/utils/shortName'

import {
  ADMIN_AUDIT_LOG_ROUTE,
  ADMIN_BENEFIT_CARDS_ROUTE,
  ADMIN_BOOKING_RULES_ROUTE,
  ADMIN_CUSTOMER_GROUPS_ROUTE,
  ADMIN_LOOK_ROUTE,
  ADMIN_OPENING_HOURS_ROUTE,
  ADMIN_PRICE_LISTS_ROUTE,
  ADMIN_RESOURCES_ROUTE,
  ADMIN_STAFF_ROUTE,
  ADMIN_SUPPORT_ACCESS_ROUTE,
  CHECK_IN_ROUTE,
  CUSTOMERS_ROUTE,
  RECEPTION_CALENDAR_ROUTE,
} from './routes'
import { NavCaption, SidebarLogo } from './StaffLayout.styles'

// Staff shell (screen-admin-staff): sidebar with the sections the role may open, who is signed in, sign-out.
export const StaffLayout = () => {
  const { t } = useTranslation()
  const { signOut } = useAuthActions()
  const me = useMe().data
  useApplyProfileLanguage(me?.profile?.language)
  const staff = me?.staff ?? null
  const navigate = useNavigate()
  // Gone under "Vypnuto" (G-K11); while the rules load it stays, as most centres have check-in on.
  const checkInOff = useBookingRulesGet({ query: { retry: false } }).data?.checkIn.mode === 'off'
  // "/" focuses the customer search from any staff screen; without one mounted it opens the customers page.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (focusCustomerSearch(event) === 'missing') void navigate(CUSTOMERS_ROUTE)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [navigate])
  return (
    <Shell>
      <Sidebar>
        <SidebarLogo />
        <SideNav aria-label={t('nav.desk')}>
          <SideNavLink to={RECEPTION_CALENDAR_ROUTE}>
            <CalendarIcon />
            {t('nav.calendar')}
          </SideNavLink>
          <SideNavLink to={CUSTOMERS_ROUTE}>
            <UsersIcon />
            {t('nav.customers')}
          </SideNavLink>
          {!checkInOff && (
            <SideNavLink to={CHECK_IN_ROUTE}>
              <ScanIcon />
              {t('nav.checkIn')}
            </SideNavLink>
          )}
        </SideNav>
        {staff && hasStaffRole(staff.role, 'centre_admin') && (
          <SideNav aria-label={t('nav.label')}>
            <NavCaption>{t('nav.settings')}</NavCaption>
            <SideNavLink to={ADMIN_RESOURCES_ROUTE}>
              <CourtIcon />
              {t('nav.resources')}
            </SideNavLink>
            <SideNavLink to={ADMIN_OPENING_HOURS_ROUTE}>
              <ClockIcon />
              {t('nav.openingHours')}
            </SideNavLink>
            <SideNavLink to={ADMIN_PRICE_LISTS_ROUTE}>
              <TagIcon />
              {t('nav.priceLists')}
            </SideNavLink>
            <SideNavLink to={ADMIN_CUSTOMER_GROUPS_ROUTE}>
              <StudentIcon />
              {t('nav.customerGroups')}
            </SideNavLink>
            <SideNavLink to={ADMIN_BOOKING_RULES_ROUTE}>
              <ListIcon />
              {t('nav.bookingRules')}
            </SideNavLink>
            <SideNavLink to={ADMIN_BENEFIT_CARDS_ROUTE}>
              <BenefitCardIcon />
              {t('nav.benefitCards')}
            </SideNavLink>
            <SideNavLink to={ADMIN_LOOK_ROUTE}>
              <PaletteIcon />
              {t('nav.look')}
            </SideNavLink>
            <SideNavLink to={ADMIN_STAFF_ROUTE}>
              <UserIcon />
              {t('nav.staff')}
            </SideNavLink>
            <SideNavLink to={ADMIN_SUPPORT_ACCESS_ROUTE}>
              <ShieldIcon />
              {t('nav.supportAccess')}
            </SideNavLink>
            <SideNavLink to={ADMIN_AUDIT_LOG_ROUTE}>
              <HistoryIcon />
              {t('nav.auditLog')}
            </SideNavLink>
          </SideNav>
        )}
        {me && staff && (
          <SidebarWho
            initials={initials(me.account.firstName, me.account.lastName)}
            name={shortName(me.account.firstName, me.account.lastName, me.account.email)}
            role={t(`staff.role.${staff.role}`)}
            onSignOut={() => void signOut()}
          />
        )}
      </Sidebar>
      <Main>
        <ShellOutlet />
      </Main>
    </Shell>
  )
}
