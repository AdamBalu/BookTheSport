import { Controller, INestApplication, Module, Post } from '@nestjs/common'

import { Access } from '../../src/auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { Needs } from '../../src/tenancy/needs.decorator'
import { createTestApp } from '../create-app'
import { inventory } from '../utils/route-inventory.utils'

/**
 * Where a staff write is logged: `audit` (`AuditLogEntry`), `booking_event` (`BookingEvent`), `read` (a POST that
 * changes nothing), or `none: <why>`.
 */
type LogDecision = 'audit' | 'booking_event' | 'read' | `none: ${string}`

const THIS_FILE = 'api/test/audit/audit-coverage.e2e-spec.ts'
const ADD_THE_ROUTE = `Add each route to AUDITED_WRITES in ${THIS_FILE}, one line: '<METHOD> /<path>': 'audit' | 'booking_event' | 'read' | 'none: <why>'.`

/**
 * Centre administration design §5.2 (XC-16, XC-26): every staff or kiosk route that is not a GET, with where it is
 * logged. A new route without a line fails this spec, and so does a line whose route is gone.
 */
const AUDITED_WRITES: Record<string, LogDecision> = {
  'POST /discount-codes': 'audit',
  'PATCH /discount-codes/:discountCodeId': 'audit',
  'POST /discount-codes/:discountCodeId/archive': 'audit',
  'POST /products': 'audit',
  'PATCH /products/:productId': 'audit',
  'PUT /products/:productId/items': 'audit',
  'POST /products/:productId/archive': 'audit',
  'POST /products/:productId/restore': 'audit',
  'DELETE /customers/:customerId/block': 'audit',
  'DELETE /customers/:customerId/notes/:noteId': 'audit',
  'DELETE /opening-hours/exceptions/:exceptionId': 'audit',
  'DELETE /opening-hours/schedules/:scheduleId': 'audit',
  'DELETE /payment-gateway': 'audit',
  'DELETE /pricing/price-lists/:priceListId': 'audit',
  'DELETE /reception/check-in/kiosks/:kioskId': 'audit',
  'DELETE /resource-closures/:closureId': 'audit',
  'DELETE /site/photos/:photoId': 'audit',
  'POST /customers/:customerId/credit/restore-expired': 'audit',
  'PATCH /benefit-providers/:providerId': 'audit',
  'PATCH /catalogue/activities/:activityId': 'audit',
  'PATCH /catalogue/add-ons/:addOnId': 'audit',
  'PATCH /catalogue/resources/:resourceId': 'audit',
  'PATCH /company': 'audit',
  'PATCH /credit-settings': 'audit',
  'PATCH /customers/:customerId': 'audit',
  'PATCH /number-series/:kind': 'audit',
  'PATCH /opening-hours/exceptions/:exceptionId': 'audit',
  'PATCH /payment-gateway/mode': 'audit',
  'PATCH /pricing/customer-groups/:groupId': 'audit',
  'PATCH /resource-closures/:closureId': 'audit',
  'PATCH /staff/:staffMemberId': 'audit',
  'POST /audit-log/export': 'audit',
  'POST /benefit-providers': 'audit',
  'POST /catalogue/activities': 'audit',
  'POST /catalogue/activities/:activityId/add-ons': 'audit',
  'POST /catalogue/activities/:activityId/archive': 'audit',
  'POST /catalogue/activities/:activityId/restore': 'audit',
  'POST /catalogue/add-ons/:addOnId/archive': 'audit',
  'POST /catalogue/add-ons/:addOnId/restore': 'audit',
  'POST /catalogue/resources': 'audit',
  'POST /catalogue/resources/:resourceId/archive': 'audit',
  'POST /catalogue/resources/:resourceId/restore': 'audit',
  'POST /customers/:customerId/anonymise': 'audit',
  'POST /customers/:customerId/booking-limit/lift': 'audit',
  'POST /customers/:customerId/data-export': 'audit',
  'POST /customers/:customerId/group-memberships': 'audit',
  'POST /customers/:customerId/group-memberships/:membershipId/revoke': 'audit',
  'POST /customers/:customerId/merge': 'audit',
  'POST /customers/:customerId/notes': 'audit',
  'POST /customers/duplicates/dismissals': 'audit',
  'POST /customers/export': 'audit',
  'POST /customers/list': 'read',
  'POST /customers/search': 'read',
  'POST /customers/walk-in': 'audit',
  'POST /opening-hours/exceptions': 'audit',
  'POST /pricing/customer-groups': 'audit',
  'POST /pricing/customer-groups/:groupId/archive': 'audit',
  'POST /pricing/customer-groups/:groupId/restore': 'audit',
  'POST /pricing/desk-quotes': 'read',
  'POST /pricing/price-lists': 'audit',
  'POST /pricing/price-lists/:priceListId/archive': 'audit',
  'POST /pricing/price-lists/:priceListId/publish': 'audit',
  'POST /pricing/price-lists/preview': 'read',
  'POST /reception/bookings': 'booking_event',
  'POST /reception/bookings/:bookingId/cancel': 'booking_event',
  'POST /reception/bookings/:bookingId/check-in': 'booking_event',
  'POST /reception/bookings/:bookingId/check-in/undo': 'booking_event',
  'POST /reception/bookings/:bookingId/move': 'booking_event',
  'POST /reception/bookings/:bookingId/move-preview': 'read',
  'POST /reception/bookings/summaries': 'read',
  'POST /reception/bookings/:bookingId/no-show': 'booking_event',
  'POST /due-parts/:duePartId/write-off': 'audit',
  'POST /payments/:paymentId/refunds': 'audit',
  'POST /refunds/:refundId/resolve': 'audit',
  'POST /reception/customers/:customerId/credit/payouts': 'audit',
  'POST /reception/customers/:customerId/credit/top-ups': 'audit',
  'POST /reception/payments': 'audit',
  'POST /reception/product-sales': 'audit',
  'POST /reception/bookings/:bookingId/pass': 'audit',
  'DELETE /reception/bookings/:bookingId/pass': 'audit',
  'POST /reception/passes/:passId/draw': 'audit',
  // A pass entry audits on `Pass`; a membership entry moves nothing, and its attendance row names the staff member.
  'POST /reception/entries/arrive': 'audit',
  'POST /reception/entries': 'audit',
  'POST /reception/entries/:entryId/undo': 'audit',
  'POST /reception/passes/:passId/adjust': 'audit',
  'POST /reception/passes/:passId/void': 'audit',
  'POST /reception/vouchers/:voucherId/void': 'audit',
  'POST /reception/memberships/:membershipId/void': 'audit',
  // An imported holding ends with no refund, so its audit line carries the reason (holding-voids.service.ts).
  'POST /reception/passes/:passId/void/imported': 'audit',
  'POST /reception/vouchers/:voucherId/void/imported': 'audit',
  'POST /reception/memberships/:membershipId/void/imported': 'audit',
  'POST /reception/payments/:paymentId/invoice': 'audit',
  'POST /reception/payments/daily/export':
    'none: no customer names, not a personal-data export (payments design §2.14)',
  'POST /reception/payments/preview': 'read',
  'POST /reception/check-in/kiosks': 'audit',
  'POST /reception/codes/check': 'read',
  // The view of the customer it answers goes to the personal-data log (XC-16); it changes nothing.
  'POST /reception/check-ins/lookup': 'read',
  'POST /resource-closures': 'audit',
  'POST /self-check-in': 'booking_event',
  'POST /payment-gateway/test': 'none: asks the gateway, changes nothing',
  'POST /site/logo-uploads': 'none: an upload changes nothing the public sees; PUT /site/look audits the logo it uses',
  'POST /site/look/check': 'read',
  'POST /site/photos': 'audit',
  'POST /staff': 'audit',
  'POST /staff/:staffMemberId/invitation': 'audit',
  'POST /staff/:staffMemberId/two-factor-reset': 'audit',
  'POST /support-grants/:grantId/approve': 'audit',
  'POST /support-grants/:grantId/decline': 'audit',
  'POST /support-grants/:grantId/revoke': 'audit',
  'PUT /benefit-providers/:providerId/coverage/:activityId': 'audit',
  'PUT /booking/rules': 'audit',
  'PUT /payment-gateway': 'audit',
  'PUT /customer-data/retention': 'audit',
  'PUT /customers/:customerId/block': 'audit',
  'PUT /customers/:customerId/pay-later': 'audit',
  'PUT /opening-hours/schedules': 'audit',
  'PUT /pricing/price-lists/:priceListId': 'audit',
  'PUT /site/details': 'audit',
  'PUT /site/look': 'audit',
  'PUT /site/photos/order': 'audit',
}

const PROBE_ROUTE = 'POST /audit-coverage-probe'

/** Spec-local: a new staff write with no decision. */
@Access.staff(StaffRoleEnum.RECEPTION)
@Needs.core()
@Controller('audit-coverage-probe')
class UndeclaredWriteController {
  @Post()
  post(): string {
    return 'reached'
  }
}

@Module({ controllers: [UndeclaredWriteController] })
class UndeclaredWriteModule {}

/** The staff and kiosk writes of the app: GET never changes anything, and customer routes are not staff actions. */
const staffWrites = (app: INestApplication): string[] =>
  inventory(app)
    .filter((entry) => (entry.access === 'staff' || entry.access === 'kiosk') && !entry.route.startsWith('GET '))
    .map((entry) => entry.route)

const withoutDecision = (routes: string[]) => routes.filter((route) => !(route in AUDITED_WRITES))

describe('Every staff change declares its log (centre administration design §5.2)', () => {
  it('has a decision for every staff write, and none for a route that is gone', async () => {
    const app = await createTestApp()
    try {
      const routes = staffWrites(app)
      expect({ missing: withoutDecision(routes), hint: ADD_THE_ROUTE }).toEqual({ missing: [], hint: ADD_THE_ROUTE })
      expect(Object.keys(AUDITED_WRITES).filter((route) => !routes.includes(route))).toEqual([])
    } finally {
      await app.close()
    }
  })

  it('fails for a new staff write without a decision', async () => {
    const app = await createTestApp({ imports: [UndeclaredWriteModule] })
    try {
      expect(withoutDecision(staffWrites(app))).toEqual([PROBE_ROUTE])
    } finally {
      await app.close()
    }
  })

  it('says why a route logs nothing', () => {
    const reasons = Object.values(AUDITED_WRITES).filter((decision) => decision.startsWith('none'))
    expect(reasons.every((decision) => decision.length > 'none: '.length)).toBe(true)
  })
})
