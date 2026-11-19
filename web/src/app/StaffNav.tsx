import { useTranslation } from 'react-i18next'

import { useBookingRulesGet } from 'src/api/endpoints/booking-rules/booking-rules'
import { hasStaffRole } from 'src/auth/staffRole'
import { useMe } from 'src/auth/useMe'
import { useCentre } from 'src/centre/useCentre'
import {
  BenefitCardIcon,
  BuildingIcon,
  CalendarIcon,
  CashIcon,
  ClockIcon,
  CourtIcon,
  GroupIcon,
  HistoryIcon,
  PaletteIcon,
  RefundIcon,
  RulesIcon,
  ScanIcon,
  ShieldIcon,
  TagIcon,
  TicketIcon,
  UserIcon,
  UsersIcon,
} from 'src/components/icons/icons'
import { mayRefund } from 'src/components/payment/mayRefund'
import { useRailGrowTarget } from 'src/components/rail/useRailGrowTarget'
import { SideNav, SideNavLink } from 'src/components/SidebarShell.styles'

import {
  ADMIN_AUDIT_LOG_ROUTE,
  ADMIN_BENEFIT_CARDS_ROUTE,
  ADMIN_BOOKING_RULES_ROUTE,
  ADMIN_COMPANY_ROUTE,
  ADMIN_CREDIT_ROUTE,
  ADMIN_CUSTOMER_GROUPS_ROUTE,
  ADMIN_LOOK_ROUTE,
  ADMIN_OPENING_HOURS_ROUTE,
  ADMIN_PRICE_LISTS_ROUTE,
  ADMIN_PRODUCTS_HOME_ROUTE,
  ADMIN_RESOURCES_ROUTE,
  ADMIN_STAFF_ROUTE,
  ADMIN_SUPPORT_ACCESS_ROUTE,
  CHECK_IN_ROUTE,
  CUSTOMERS_ROUTE,
  RECEPTION_CALENDAR_ROUTE,
  RECEPTION_PAYMENTS_ROUTE,
  REFUNDS_ROUTE,
} from './routes'
import { NavCaption, NavLabel } from './StaffLayout.styles'

import type { ComponentType } from 'react'
import type { CentreModulesDto } from 'src/api/model'

// With passes and vouchers off, credit settings are all that is left under "Produkty", so the link goes straight there.
// A trial invites no staff (design §3.3).
const adminLinks = ({ reservations, passes, vouchers, credit, benefitCards }: CentreModulesDto, trial: boolean) => [
  { to: ADMIN_RESOURCES_ROUTE, Icon: CourtIcon, label: reservations ? 'nav.resources' : 'nav.activities' },
  { to: ADMIN_OPENING_HOURS_ROUTE, Icon: ClockIcon, label: 'nav.openingHours' },
  ...(reservations ? [{ to: ADMIN_PRICE_LISTS_ROUTE, Icon: TagIcon, label: 'nav.priceLists' }] : []),
  { to: ADMIN_CUSTOMER_GROUPS_ROUTE, Icon: GroupIcon, label: 'nav.customerGroups' },
  ...(reservations ? [{ to: ADMIN_BOOKING_RULES_ROUTE, Icon: RulesIcon, label: 'nav.bookingRules' }] : []),
  ...(passes || vouchers || credit
    ? [
        {
          to: passes || vouchers ? ADMIN_PRODUCTS_HOME_ROUTE : ADMIN_CREDIT_ROUTE,
          Icon: TicketIcon,
          label: 'nav.products',
        },
      ]
    : []),
  ...(benefitCards ? [{ to: ADMIN_BENEFIT_CARDS_ROUTE, Icon: BenefitCardIcon, label: 'nav.benefitCards' }] : []),
  { to: ADMIN_LOOK_ROUTE, Icon: PaletteIcon, label: 'nav.look' },
  { to: ADMIN_COMPANY_ROUTE, Icon: BuildingIcon, label: 'nav.company' },
  ...(trial ? [] : [{ to: ADMIN_STAFF_ROUTE, Icon: UserIcon, label: 'nav.staff' }]),
  { to: ADMIN_SUPPORT_ACCESS_ROUTE, Icon: ShieldIcon, label: 'nav.supportAccess' },
  { to: ADMIN_AUDIT_LOG_ROUTE, Icon: HistoryIcon, label: 'nav.auditLog' },
]

type StaffNavLinkProps = { to: string; Icon: ComponentType; label: string; rail: boolean; onNavigate?: () => void }

// On the rail only the icon shows: the link grows to show its name, on hover and on keyboard focus, and keeps the name.
const StaffNavLink = ({ to, Icon, label, rail, onNavigate }: StaffNavLinkProps) => {
  const grow = useRailGrowTarget({ label, icon: <Icon />, to })
  return (
    <SideNavLink to={to} onClick={onNavigate} {...grow}>
      <Icon />
      <NavLabel rail={rail}>{label}</NavLabel>
    </SideNavLink>
  )
}

// The sections the role may open, in the sidebar and in the phone menu.
export const StaffNav = ({ onNavigate, rail = false }: { onNavigate?: () => void; rail?: boolean }) => {
  const { t } = useTranslation()
  const staff = useMe().data?.staff ?? null
  const { modules, trial } = useCentre()
  const { reservations, checkIn } = modules
  // Gone under "Vypnuto" (G-K11); while the rules load it stays, as most centres have check-in on.
  const checkInOff =
    useBookingRulesGet({ query: { enabled: reservations && checkIn, retry: false } }).data?.checkIn.mode === 'off'
  const shared = { rail, onNavigate }
  return (
    <>
      <SideNav aria-label={t('nav.desk')}>
        {reservations && (
          <StaffNavLink to={RECEPTION_CALENDAR_ROUTE} Icon={CalendarIcon} label={t('nav.calendar')} {...shared} />
        )}
        <StaffNavLink to={CUSTOMERS_ROUTE} Icon={UsersIcon} label={t('nav.customers')} {...shared} />
        {checkIn && !checkInOff && (
          <StaffNavLink
            to={CHECK_IN_ROUTE}
            Icon={ScanIcon}
            label={t(reservations ? 'nav.checkIn' : 'nav.entries')}
            {...shared}
          />
        )}
        <StaffNavLink to={RECEPTION_PAYMENTS_ROUTE} Icon={CashIcon} label={t('nav.dailyPayments')} {...shared} />
        {mayRefund(staff) && <StaffNavLink to={REFUNDS_ROUTE} Icon={RefundIcon} label={t('nav.refunds')} {...shared} />}
      </SideNav>
      {staff && hasStaffRole(staff.role, 'centre_admin') && (
        <SideNav aria-label={t('nav.label')}>
          <NavCaption rail={rail}>
            <NavLabel rail={rail}>{t('nav.settings')}</NavLabel>
          </NavCaption>
          {adminLinks(modules, trial !== null).map(({ to, Icon, label }) => (
            <StaffNavLink key={to} to={to} Icon={Icon} label={t(label)} {...shared} />
          ))}
        </SideNav>
      )}
    </>
  )
}
