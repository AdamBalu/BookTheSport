import { createBrowserRouter, Outlet, type RouteObject } from 'react-router'

import { setSignInNavigator } from 'src/auth/oidc'
import { RequireProfile } from 'src/auth/RequireProfile'
import { RequireSignIn } from 'src/auth/RequireSignIn'
import { RequireStaff } from 'src/auth/RequireStaff'
import { NotFoundView } from 'src/components/NotFoundView'
import { PageLoader } from 'src/components/PageLoader'
import { ProductsHomeRedirect } from 'src/components/product-tabs/ProductsHomeRedirect'
import { MyPaymentsView } from 'src/features/account/MyPaymentsView'
import { ProfileCompleteView } from 'src/features/account/ProfileCompleteView'
import { ProfileView } from 'src/features/account/ProfileView'
import { AuditLogView } from 'src/features/audit-log/AuditLogView'
import { BenefitCardsView } from 'src/features/benefit-cards/BenefitCardsView'
import { BookingView } from 'src/features/booking/BookingView'
import { BookingRulesView } from 'src/features/booking-rules/BookingRulesView'
import { ResourcesView } from 'src/features/catalogue/ResourcesView'
import { CheckInPage } from 'src/features/check-in/CheckInPage'
import { CheckInShell } from 'src/features/check-in/CheckInShell'
import { CheckoutStartView } from 'src/features/checkout/CheckoutStartView'
import { CheckoutView } from 'src/features/checkout/CheckoutView'
import { ConfirmedView } from 'src/features/checkout/ConfirmedView'
import { CompanyView } from 'src/features/company/CompanyView'
import { CreditSettingsView } from 'src/features/credit-settings/CreditSettingsView'
import { CustomerGroupsView } from 'src/features/customer-groups/CustomerGroupsView'
import { CustomerCardView } from 'src/features/customers/card/CustomerCardView'
import { CustomersListView } from 'src/features/customers/list/CustomersListView'
import { DailyPaymentsView } from 'src/features/daily-payments/DailyPaymentsView'
import { BookingDetailView } from 'src/features/my-bookings/BookingDetailView'
import { MyBookingsView } from 'src/features/my-bookings/MyBookingsView'
import { MyOrderView } from 'src/features/my-bookings/MyOrderView'
import { OpeningHoursView } from 'src/features/opening-hours/OpeningHoursView'
import { PassesView } from 'src/features/passes/PassesView'
import { ProductCheckoutView } from 'src/features/passes/ProductCheckoutView'
import { PaymentReturnView } from 'src/features/payment-return/PaymentReturnView'
import { PriceListsView } from 'src/features/price-lists/PriceListsView'
import { ProductsView } from 'src/features/products/ProductsView'
import { CentreTextView } from 'src/features/public-site/CentreTextView'
import { ReceptionCalendarView } from 'src/features/reception-calendar/ReceptionCalendarView'
import { RefundsView } from 'src/features/refunds/RefundsView'
import { SelfCheckInView } from 'src/features/self-check-in/SelfCheckInView'
import { SiteDetailsView } from 'src/features/site-details/SiteDetailsView'
import { LookView } from 'src/features/site-look/LookView'
import { StaffView } from 'src/features/staff/StaffView'
import { SupportAccessView } from 'src/features/support-access/SupportAccessView'
import { WalletView } from 'src/features/wallet/WalletView'

import { CustomerLayout } from './CustomerLayout'
import { DeskShell } from './DeskShell'
import { HomeRoute } from './HomeRoute'
import { IndexRedirect } from './IndexRedirect'
import { NotInTrial } from './NotInTrial'
import { RequireModule } from './RequireModule'
import { RequireWallet } from './RequireWallet'
import { RouteErrorBoundary } from './RouteErrorBoundary'
import {
  ADMIN_AUDIT_LOG_ROUTE,
  ADMIN_BENEFIT_CARDS_ROUTE,
  ADMIN_BOOKING_RULES_ROUTE,
  ADMIN_COMPANY_ROUTE,
  ADMIN_CREDIT_ROUTE,
  ADMIN_CUSTOMER_GROUPS_ROUTE,
  ADMIN_LOOK_DETAILS_ROUTE,
  ADMIN_LOOK_ROUTE,
  ADMIN_OPENING_HOURS_ROUTE,
  ADMIN_PRICE_LISTS_ROUTE,
  ADMIN_PRODUCTS_HOME_ROUTE,
  ADMIN_PRODUCTS_ROUTE,
  ADMIN_RESOURCES_ROUTE,
  ADMIN_STAFF_ROUTE,
  ADMIN_SUPPORT_ACCESS_ROUTE,
  BOOK_ACTIVITY_ROUTE,
  BOOK_ROUTE,
  BOOKING_CONFIRMED_ROUTE,
  CHECK_IN_ROUTE,
  CHECKOUT_ROUTE,
  CHECKOUT_START_ROUTE,
  CUSTOMER_ROUTE,
  CUSTOMERS_ROUTE,
  DEV_COMPONENTS_ROUTE,
  MY_BOOKING_ROUTE,
  MY_BOOKINGS_ROUTE,
  MY_ORDER_ROUTE,
  MY_PAYMENTS_ROUTE,
  PASSES_ROUTE,
  PAYMENT_RETURN_ROUTE,
  PRIVACY_ROUTE,
  PRODUCT_CHECKOUT_ROUTE,
  PROFILE_COMPLETE_ROUTE,
  PROFILE_ROUTE,
  RECEPTION_CALENDAR_ROUTE,
  RECEPTION_PAYMENTS_ROUTE,
  REFUNDS_ROUTE,
  RULES_ROUTE,
  SELF_CHECK_IN_ROUTE,
  STAFF_HOME_ROUTE,
  START_ROUTE,
  TERMS_ROUTE,
  WALLET_ROUTE,
} from './routes'
import { StaffHomeRedirect } from './StaffHomeRedirect'

export const appRoutes: RouteObject[] = [
  {
    path: '/',
    element: <Outlet />,
    errorElement: <RouteErrorBoundary />,
    children: [
      {
        path: START_ROUTE,
        element: (
          <RequireSignIn>
            <IndexRedirect />
          </RequireSignIn>
        ),
      },
      {
        element: <CustomerLayout />,
        children: [
          { index: true, element: <HomeRoute /> },
          {
            path: BOOK_ROUTE,
            element: (
              <RequireModule needs="reservations">
                <BookingView />
              </RequireModule>
            ),
          },
          {
            path: BOOK_ACTIVITY_ROUTE,
            element: (
              <RequireModule needs="reservations">
                <BookingView />
              </RequireModule>
            ),
          },
          { path: TERMS_ROUTE, element: <CentreTextView text="terms" /> },
          { path: RULES_ROUTE, element: <CentreTextView text="rules" /> },
          { path: PRIVACY_ROUTE, element: <CentreTextView text="privacy" /> },
        ],
      },
      {
        element: (
          <RequireSignIn>
            <CustomerLayout />
          </RequireSignIn>
        ),
        children: [
          {
            path: PROFILE_ROUTE,
            element: (
              <RequireProfile>
                <ProfileView />
              </RequireProfile>
            ),
          },
          {
            path: WALLET_ROUTE,
            element: (
              <RequireProfile>
                <RequireWallet>
                  <WalletView />
                </RequireWallet>
              </RequireProfile>
            ),
          },
          {
            path: PASSES_ROUTE,
            element: (
              <RequireModule anyOf={['passes', 'vouchers']}>
                <RequireProfile>
                  <PassesView />
                </RequireProfile>
              </RequireModule>
            ),
          },
          {
            path: PRODUCT_CHECKOUT_ROUTE,
            element: (
              <RequireModule anyOf={['passes', 'vouchers']}>
                <RequireProfile>
                  <ProductCheckoutView />
                </RequireProfile>
              </RequireModule>
            ),
          },
          {
            path: MY_PAYMENTS_ROUTE,
            element: (
              <RequireProfile>
                <MyPaymentsView />
              </RequireProfile>
            ),
          },
          { path: PROFILE_COMPLETE_ROUTE, element: <ProfileCompleteView /> },
          {
            path: CHECKOUT_START_ROUTE,
            element: (
              <RequireModule needs="reservations">
                <RequireProfile>
                  <CheckoutStartView />
                </RequireProfile>
              </RequireModule>
            ),
          },
          {
            path: CHECKOUT_ROUTE,
            element: (
              <RequireModule needs="reservations">
                <RequireProfile>
                  <CheckoutView />
                </RequireProfile>
              </RequireModule>
            ),
          },
          {
            path: BOOKING_CONFIRMED_ROUTE,
            element: (
              <RequireModule needs="reservations">
                <RequireProfile>
                  <ConfirmedView />
                </RequireProfile>
              </RequireModule>
            ),
          },
          {
            path: PAYMENT_RETURN_ROUTE,
            element: (
              <RequireProfile>
                <PaymentReturnView />
              </RequireProfile>
            ),
          },
          {
            path: MY_BOOKINGS_ROUTE,
            element: (
              <RequireModule needs="reservations">
                <RequireProfile>
                  <MyBookingsView />
                </RequireProfile>
              </RequireModule>
            ),
          },
          {
            path: MY_BOOKING_ROUTE,
            element: (
              <RequireModule needs="reservations">
                <RequireProfile>
                  <BookingDetailView />
                </RequireProfile>
              </RequireModule>
            ),
          },
          {
            path: MY_ORDER_ROUTE,
            element: (
              <RequireModule needs="reservations">
                <RequireProfile>
                  <MyOrderView />
                </RequireProfile>
              </RequireModule>
            ),
          },
        ],
      },
      {
        path: CHECK_IN_ROUTE,
        element: (
          <RequireSignIn>
            <RequireStaff minRole="reception">
              <RequireModule needs="checkIn">
                <CheckInShell>
                  <CheckInPage />
                </CheckInShell>
              </RequireModule>
            </RequireStaff>
          </RequireSignIn>
        ),
      },
      {
        element: (
          <RequireSignIn>
            <DeskShell />
          </RequireSignIn>
        ),
        children: [
          {
            path: STAFF_HOME_ROUTE,
            element: (
              <RequireStaff minRole="reception">
                <StaffHomeRedirect />
              </RequireStaff>
            ),
          },
          {
            path: RECEPTION_PAYMENTS_ROUTE,
            element: (
              <RequireStaff minRole="reception">
                <DailyPaymentsView />
              </RequireStaff>
            ),
          },
          {
            path: REFUNDS_ROUTE,
            element: (
              <RequireStaff minRole="reception">
                <RefundsView />
              </RequireStaff>
            ),
          },
          {
            path: RECEPTION_CALENDAR_ROUTE,
            element: (
              <RequireStaff minRole="reception">
                <RequireModule needs="reservations">
                  <ReceptionCalendarView />
                </RequireModule>
              </RequireStaff>
            ),
          },
          { path: CUSTOMERS_ROUTE, element: <CustomersListView /> },
          { path: CUSTOMER_ROUTE, element: <CustomerCardView /> },
          {
            path: ADMIN_RESOURCES_ROUTE,
            element: (
              <RequireStaff minRole="centre_admin">
                <ResourcesView />
              </RequireStaff>
            ),
          },
          {
            path: ADMIN_OPENING_HOURS_ROUTE,
            element: (
              <RequireStaff minRole="centre_admin">
                <OpeningHoursView />
              </RequireStaff>
            ),
          },
          {
            path: ADMIN_PRICE_LISTS_ROUTE,
            element: (
              <RequireStaff minRole="centre_admin">
                <RequireModule needs="reservations">
                  <PriceListsView />
                </RequireModule>
              </RequireStaff>
            ),
          },
          {
            path: ADMIN_CUSTOMER_GROUPS_ROUTE,
            element: (
              <RequireStaff minRole="centre_admin">
                <CustomerGroupsView />
              </RequireStaff>
            ),
          },
          {
            path: ADMIN_CREDIT_ROUTE,
            element: (
              <RequireStaff minRole="centre_admin">
                <RequireModule needs="credit">
                  <CreditSettingsView />
                </RequireModule>
              </RequireStaff>
            ),
          },
          {
            path: ADMIN_BOOKING_RULES_ROUTE,
            element: (
              <RequireStaff minRole="centre_admin">
                <RequireModule needs="reservations">
                  <BookingRulesView />
                </RequireModule>
              </RequireStaff>
            ),
          },
          {
            path: ADMIN_PRODUCTS_HOME_ROUTE,
            element: (
              <RequireModule anyOf={['passes', 'vouchers']}>
                <ProductsHomeRedirect />
              </RequireModule>
            ),
          },
          {
            path: ADMIN_PRODUCTS_ROUTE,
            element: (
              <RequireStaff minRole="centre_admin">
                <RequireModule anyOf={['passes', 'vouchers']}>
                  <ProductsView />
                </RequireModule>
              </RequireStaff>
            ),
          },
          {
            path: ADMIN_BENEFIT_CARDS_ROUTE,
            element: (
              <RequireStaff minRole="centre_admin">
                <RequireModule needs="benefitCards">
                  <BenefitCardsView />
                </RequireModule>
              </RequireStaff>
            ),
          },
          {
            path: ADMIN_LOOK_ROUTE,
            element: (
              <RequireStaff minRole="centre_admin">
                <LookView />
              </RequireStaff>
            ),
          },
          {
            path: ADMIN_LOOK_DETAILS_ROUTE,
            element: (
              <RequireStaff minRole="centre_admin">
                <SiteDetailsView />
              </RequireStaff>
            ),
          },
          {
            path: ADMIN_COMPANY_ROUTE,
            element: (
              <RequireStaff minRole="centre_admin">
                <CompanyView />
              </RequireStaff>
            ),
          },
          {
            path: ADMIN_STAFF_ROUTE,
            element: (
              <RequireStaff minRole="centre_admin">
                <NotInTrial>
                  <StaffView />
                </NotInTrial>
              </RequireStaff>
            ),
          },
          {
            path: ADMIN_SUPPORT_ACCESS_ROUTE,
            element: (
              <RequireStaff minRole="centre_admin">
                <SupportAccessView />
              </RequireStaff>
            ),
          },
          {
            path: ADMIN_AUDIT_LOG_ROUTE,
            element: (
              <RequireStaff minRole="centre_admin">
                <AuditLogView />
              </RequireStaff>
            ),
          },
        ],
      },
      { path: SELF_CHECK_IN_ROUTE, element: <SelfCheckInView /> },
      { path: '*', element: <NotFoundView /> },
    ],
  },
  ...(import.meta.env.DEV
    ? [
        {
          path: DEV_COMPONENTS_ROUTE,
          errorElement: <RouteErrorBoundary />,
          hydrateFallbackElement: <PageLoader />,
          lazy: async () => {
            const { ComponentShowcase } = await import('src/features/dev-showcase/ComponentShowcase')
            return { Component: ComponentShowcase }
          },
        },
      ]
    : []),
]

export const router = createBrowserRouter(appRoutes)

setSignInNavigator((to) => {
  void router.navigate(to, { replace: true })
})
