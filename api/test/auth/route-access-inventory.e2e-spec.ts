import { Controller, Get, INestApplication, Module, Patch, Post } from '@nestjs/common'
import { PATH_METADATA } from '@nestjs/common/constants'
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { Public } from '../../src/auth/authentication/public.decorator'
import { Access } from '../../src/auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { KIOSK_ROUTES, SUPPORT_ROUTES } from '../../src/auth/route-access'
import { PLATFORM_TAG } from '../../src/platform/config'
import { isAvailableWhenSuspendedOf } from '../../src/tenancy/available-when-suspended.decorator'
import { CentreModuleEnum } from '../../src/tenancy/centre-modules'
import { CentreScope } from '../../src/tenancy/centre-scope.decorator'
import { ModuleRequirement, Needs } from '../../src/tenancy/needs.decorator'
import { createTestApp } from '../create-app'
import { centreUrl, seedTestCentres, setCentreModules } from '../utils/centre.utils'
import { inventory, RouteEntry } from '../utils/route-inventory.utils'

/** Spec-local probes: each declaration the inventory must reject. */
@Controller('inventory-undeclared')
class UndeclaredController {
  @Get()
  get(): string {
    return 'reached'
  }
}

class StaffBaseController {
  @Get('inherited')
  inherited(): string {
    return 'reached'
  }
}

@Controller('inventory-inherited')
class InheritingController extends StaffBaseController {}

@CentreScope('none')
@Access.staff(StaffRoleEnum.RECEPTION)
@Controller('inventory-unscoped-staff')
class UnscopedStaffController {
  @Get()
  get(): string {
    return 'reached'
  }
}

/** A platform route left on the default `required` scope, and one explicitly `optional`. */
@Access.platformAdmin()
@Controller('inventory-scoped-platform')
class ScopedPlatformController {
  @Get()
  get(): string {
    return 'reached'
  }

  @CentreScope('optional')
  @Get('optional')
  optional(): string {
    return 'reached'
  }
}

/** T2 review: a `/platform` controller that opens one route with `@Public()` (the class rule is overridden). */
@CentreScope('none')
@Access.platformAdmin()
@Needs.core()
@Controller(`${PLATFORM_TAG}/inventory-probe`)
class PlatformPublicProbeController {
  @Get()
  get(): string {
    return 'reached'
  }

  @Public()
  @Get('public')
  open(): string {
    return 'reached'
  }
}

/** The reverse: `Access.platformAdmin()`, correctly unscoped, outside `/platform`. */
@CentreScope('none')
@Access.platformAdmin()
@Controller('inventory-platform-elsewhere')
class PlatformElsewhereController {
  @Get()
  get(): string {
    return 'reached'
  }
}

/** customer-booking ADR draft C: optional sign-in on the default `required` scope passes; on `optional` it does not. */
@Access.optionalSignIn()
@Needs.core()
@Controller('inventory-optional-sign-in')
class OptionalSignInController {
  @Get()
  get(): string {
    return 'reached'
  }

  @CentreScope('optional')
  @Get('unscoped')
  unscoped(): string {
    return 'reached'
  }
}

/**
 * XC-20: a write declaring support (not pinned), and a pinned read redeclared without it (the real card route stays
 * declared, so only the probe's entry is a problem).
 */
@Access.staff(StaffRoleEnum.RECEPTION)
@Controller('customers')
class SupportProbeController {
  @Access.staff(StaffRoleEnum.RECEPTION, { support: true })
  @Patch(':customerId')
  patch(): string {
    return 'reached'
  }

  @Get(':customerId/card')
  card(): string {
    return 'reached'
  }
}

/** Check-in design §11.1: `Access.kiosk()` on a route that is not pinned, and on one without a required centre. */
@Access.kiosk()
@Controller('inventory-kiosk')
class KioskProbeController {
  @Get()
  get(): string {
    return 'reached'
  }

  @CentreScope('optional')
  @Get('unscoped')
  unscoped(): string {
    return 'reached'
  }
}

/** The pinned kiosk route declared with staff access. */
@Access.staff(StaffRoleEnum.RECEPTION)
@Controller('self-check-in')
class PinnedKioskProbeController {
  @Post()
  post(): string {
    return 'reached'
  }
}

/** Centre modules design §7.4: a route with no tag. */
@Public()
@Controller('inventory-no-tag')
class NoModuleTagController {
  @Get()
  get(): string {
    return 'reached'
  }
}

/** A module can only be off at a centre. */
@CentreScope('none')
@Public()
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller('inventory-tag-no-centre')
class TagWithoutCentreController {
  @Get()
  get(): string {
    return 'reached'
  }
}

/** A handler's `core` overrides the class's tag, and a handler's tag overrides the class's `core`. */
@Public()
@Needs.all(CentreModuleEnum.RESERVATIONS)
@Controller('inventory-tag-override')
class TagOverrideController {
  @Get('class')
  fromClass(): string {
    return 'reached'
  }

  @Needs.core()
  @Get('core')
  core(): string {
    return 'reached'
  }

  @Needs.any(CentreModuleEnum.PASSES, CentreModuleEnum.VOUCHERS)
  @Get('any')
  any(): string {
    return 'reached'
  }
}

@Module({
  controllers: [
    NoModuleTagController,
    TagWithoutCentreController,
    TagOverrideController,
    KioskProbeController,
    PinnedKioskProbeController,
    SupportProbeController,
    OptionalSignInController,
    UndeclaredController,
    InheritingController,
    UnscopedStaffController,
    ScopedPlatformController,
    PlatformPublicProbeController,
    PlatformElsewhereController,
  ],
})
class InventoryProbeModule {}

const problems = (routes: RouteEntry[]) => routes.filter((r) => r.problem)

const CORE: ModuleRequirement = { kind: 'core' }
const CHECK_IN_ROUTES: ModuleRequirement = {
  kind: 'all',
  modules: [CentreModuleEnum.RESERVATIONS, CentreModuleEnum.CHECK_IN],
}
const BENEFIT_ROUTES: ModuleRequirement = { kind: 'all', modules: [CentreModuleEnum.BENEFIT_CARDS] }

/** Centre modules design §7.2: what must keep running whatever is off. Money, retention, erasure, boot data. */
const MUST_STAY_CORE = [
  'POST /payments/comgate/notify',
  'POST /payments/:paymentId/refunds',
  'GET /refunds',
  'POST /refunds/:refundId/resolve',
  'GET /me/payments',
  'POST /me/payments/:paymentId/refresh',
  'POST /me/payments/:paymentId/cancel',
  'POST /me/data-export',
  'DELETE /me/account',
  'POST /customers/:customerId/anonymise',
  'GET /customer-data/retention',
  'GET /centre-context',
  'GET /site/public',
  'GET /platform/centres',
]

/** Centre modules design §7.2, route by route, so a tag that changes or a route that arrives is a visible diff. */
const PINNED_BY_MODULE: Record<string, string[]> = {
  'all:benefitCards': [
    'GET /benefit-providers',
    'GET /benefit-report',
    'GET /benefit-report/visits.csv',
    'PATCH /benefit-providers/:providerId',
    'POST /benefit-providers',
    'PUT /benefit-providers/:providerId/coverage/:activityId',
  ],
  'all:credit': [
    'GET /credit-settings',
    'GET /customers/:customerId/credit',
    'GET /customers/:customerId/credit/entries',
    'GET /me/wallet/entries',
    'PATCH /credit-settings',
    'POST /customers/:customerId/credit/restore-expired',
    'POST /me/debts/credit-spend',
    'POST /me/orders/:orderId/credit-spend',
    'POST /reception/customers/:customerId/credit/payouts',
    'POST /reception/customers/:customerId/credit/top-ups',
  ],
  'all:checkIn+passes': [
    'GET /reception/entries',
    'POST /me/entry-code',
    'POST /reception/entries',
    'POST /reception/entries/:entryId/undo',
    'POST /reception/entries/arrive',
  ],
  'all:credit+onlinePayments': ['POST /me/wallet/top-ups'],
  'all:onlinePayments': [
    'DELETE /payment-gateway',
    'GET /payment-gateway',
    'GET /payment-gateway/mode/preview',
    'PATCH /payment-gateway/mode',
    'POST /bookings/orders/:orderId/pay',
    'POST /me/debts/payments',
    'POST /me/orders/:orderId/payments',
    'POST /me/product-orders',
    'POST /payment-gateway/test',
    'PUT /payment-gateway',
  ],
  'all:passes': [
    'GET /reception/memberships/:membershipId/void/preview',
    'GET /reception/passes/:passId/void/preview',
    'POST /reception/memberships/:membershipId/void',
    'POST /reception/memberships/:membershipId/void/imported',
    'POST /reception/passes/:passId/adjust',
    'POST /reception/passes/:passId/draw',
    'POST /reception/passes/:passId/void',
    'POST /reception/passes/:passId/void/imported',
  ],
  'all:reservations': [
    'DELETE /booking/watches/:watchId',
    'DELETE /bookings/orders/:orderId/hold',
    'DELETE /pricing/price-lists/:priceListId',
    'DELETE /resource-closures/:closureId',
    'GET /booking/activities',
    'GET /booking/day',
    'GET /booking/days',
    'GET /booking/rules',
    'GET /booking/slots',
    'GET /bookings/orders/:orderId',
    'GET /catalogue/activities/:activityId/add-ons',
    'GET /catalogue/availability',
    'GET /catalogue/resources',
    'GET /catalogue/resources/:resourceId',
    'GET /customers/:customerId/bookings',
    'GET /me/bookings',
    'GET /me/bookings/:bookingId',
    'GET /me/bookings/:bookingId/calendar.ics',
    'GET /me/orders',
    'GET /me/orders/:orderId/calendar.ics',
    'GET /pricing/price-lists',
    'GET /pricing/price-lists/:priceListId',
    'GET /reception/bookings/:bookingId',
    'GET /reception/bookings/:bookingId/summary',
    'GET /reception/bookings/pay-later',
    'GET /reception/calendar/activities',
    'GET /reception/calendar/day',
    'GET /reception/calendar/day/stamp',
    'GET /reception/calendar/week',
    'GET /reception/calendar/week/stamp',
    'GET /resource-closures',
    'GET /resource-closures/impact',
    'PATCH /catalogue/add-ons/:addOnId',
    'PATCH /catalogue/resources/:resourceId',
    'PATCH /resource-closures/:closureId',
    'POST /booking/price',
    'POST /bookings',
    'POST /bookings/orders/:orderId/confirm',
    'POST /bookings/orders/:orderId/hold/deferred-release',
    'POST /catalogue/activities/:activityId/add-ons',
    'POST /catalogue/add-ons/:addOnId/archive',
    'POST /catalogue/add-ons/:addOnId/restore',
    'POST /catalogue/resources',
    'POST /catalogue/resources/:resourceId/archive',
    'POST /catalogue/resources/:resourceId/restore',
    'POST /customers/:customerId/booking-limit/lift',
    'POST /me/bookings/:bookingId/cancel',
    'POST /pricing/desk-quotes',
    'POST /pricing/price-lists',
    'POST /pricing/price-lists/:priceListId/archive',
    'POST /pricing/price-lists/:priceListId/publish',
    'POST /pricing/price-lists/preview',
    'POST /pricing/quotes',
    'POST /reception/bookings',
    'POST /reception/bookings/:bookingId/cancel',
    'POST /reception/bookings/:bookingId/move',
    'POST /reception/bookings/:bookingId/move-preview',
    'POST /reception/bookings/:bookingId/no-show',
    'POST /reception/bookings/summaries',
    'POST /resource-closures',
    'PUT /booking/rules',
    'PUT /booking/watches',
    'PUT /customers/:customerId/pay-later',
    'PUT /pricing/price-lists/:priceListId',
  ],
  'all:reservations+checkIn': [
    'DELETE /reception/check-in/kiosks/:kioskId',
    'GET /reception/check-ins/arrivals',
    'GET /reception/check-ins/unresolved-cards',
    'POST /reception/bookings/:bookingId/check-in',
    'POST /reception/bookings/:bookingId/check-in/undo',
    'POST /reception/check-in/kiosks',
    'POST /reception/check-ins/lookup',
    'POST /self-check-in',
  ],
  'all:reservations+passes': [
    'DELETE /reception/bookings/:bookingId/pass',
    'GET /reception/bookings/:bookingId/pass-options',
    'POST /reception/bookings/:bookingId/pass',
  ],
  'all:vouchers': [
    'GET /discount-codes',
    'GET /me/vouchers/:voucherId/pdf',
    'GET /reception/vouchers/:voucherId/pdf',
    'GET /reception/vouchers/:voucherId/void/preview',
    'GET /reception/vouchers/imported',
    'PATCH /discount-codes/:discountCodeId',
    'POST /codes/check',
    'POST /discount-codes',
    'POST /discount-codes/:discountCodeId/archive',
    'POST /reception/codes/check',
    'POST /reception/vouchers/:voucherId/void',
    'POST /reception/vouchers/:voucherId/void/imported',
  ],
  'any:passes+vouchers': [
    'GET /me/holdings',
    'GET /me/products',
    'GET /me/products/:productId/dates',
    'GET /me/products/at-desk',
    'GET /products',
    'GET /reception/customers/:customerId/holdings',
    'GET /reception/products',
    'GET /reception/products/:productId/dates',
    'GET /site/public/products',
    'PATCH /products/:productId',
    'POST /products',
    'POST /products/:productId/archive',
    'POST /products/:productId/restore',
    'POST /reception/product-sales',
    'PUT /products/:productId/items',
  ],
}

const moduleKey = ({ modules }: RouteEntry): string => {
  if (!modules) return 'no tag'
  return modules.kind === 'core' ? 'core' : `${modules.kind}:${modules.modules.join('+')}`
}

describe('Route access inventory (ADR-0016 draft: deny by default)', () => {
  it('every route of the app declares @Public() or Access.*, staff with a required centre, platform with none', async () => {
    const app = await createTestApp()
    try {
      const routes = inventory(app)
      expect(routes).toEqual(
        expect.arrayContaining([
          { route: 'GET /health', access: 'public', modules: CORE },
          { route: 'GET /centre-context', access: 'public', modules: CORE },
          { route: 'POST /payments/comgate/notify', access: 'public', modules: CORE },
          { route: 'GET /platform/me', access: 'platformAdmin', modules: CORE },
          { route: 'GET /platform/centres', access: 'platformAdmin', modules: CORE },
          { route: 'POST /platform/centres/:centreId/admin-invitation', access: 'platformAdmin', modules: CORE },
          { route: 'POST /platform/centres/:centreId/admin-two-factor-reset', access: 'platformAdmin', modules: CORE },
        ]),
      )
      expect(problems(routes)).toEqual([])
      // XC-20: exactly the four pinned reads declare support, all staff routes.
      const support = routes.filter((r) => r.support)
      expect(support.map((r) => r.route)).toEqual([...SUPPORT_ROUTES].sort((a, b) => a.localeCompare(b)))
      expect(support.map((r) => r.route)).toEqual([
        'GET /customers/:customerId/bookings',
        'GET /customers/:customerId/card',
        'POST /customers/list',
        'POST /customers/search',
      ])
      expect(support.every((r) => r.access === 'staff')).toBe(true)
      // Check-in design §11.1: Access.kiosk() is pinned to one route (`problems` rejects it anywhere else).
      expect(KIOSK_ROUTES).toEqual(['POST /self-check-in'])
      expect(routes.filter((r) => r.access === 'kiosk')).toEqual([
        { route: 'POST /self-check-in', access: 'kiosk', modules: CHECK_IN_ROUTES },
      ])
      // Benefit-cards design §4.1: the provider routes are staff routes, and none of them declares support.
      expect(routes.filter((r) => r.route.includes('/benefit-providers'))).toEqual([
        { route: 'GET /benefit-providers', access: 'staff', modules: BENEFIT_ROUTES },
        { route: 'PATCH /benefit-providers/:providerId', access: 'staff', modules: BENEFIT_ROUTES },
        { route: 'POST /benefit-providers', access: 'staff', modules: BENEFIT_ROUTES },
        { route: 'PUT /benefit-providers/:providerId/coverage/:activityId', access: 'staff', modules: BENEFIT_ROUTES },
      ])
    } finally {
      await app.close()
    }
  })

  it('pins the routes that stay core by name, and every module route by its tag (centre modules design §7.2)', async () => {
    const app = await createTestApp()
    try {
      const routes = inventory(app)
      expect(routes.filter((r) => MUST_STAY_CORE.includes(r.route) && r.modules?.kind !== 'core')).toEqual([])
      expect(MUST_STAY_CORE.filter((name) => !routes.some((r) => r.route === name))).toEqual([])

      const byModule: Record<string, string[]> = {}
      for (const route of routes) {
        if (route.modules?.kind !== 'core') (byModule[moduleKey(route)] ??= []).push(route.route)
      }
      expect(byModule).toEqual(PINNED_BY_MODULE)
    } finally {
      await app.close()
    }
  })

  it('reads a handler tag over its class tag', async () => {
    const app = await createTestApp({ imports: [InventoryProbeModule] })
    try {
      const modulesOf = (name: string) => inventory(app).find((r) => r.route === name)?.modules
      expect(modulesOf('GET /inventory-tag-override/class')).toEqual({
        kind: 'all',
        modules: [CentreModuleEnum.RESERVATIONS],
      })
      expect(modulesOf('GET /inventory-tag-override/core')).toEqual(CORE)
      expect(modulesOf('GET /inventory-tag-override/any')).toEqual({
        kind: 'any',
        modules: [CentreModuleEnum.PASSES, CentreModuleEnum.VOUCHERS],
      })
    } finally {
      await app.close()
    }
  })

  it('guards as it reads: no tag is refused, a handler tag wins, a tag with no centre fails closed', async () => {
    const app = await createTestApp({ imports: [InventoryProbeModule] })
    try {
      const db = await seedTestCentres(app)
      const api = () => request(app.getHttpServer())
      const jih = (path: string) => centreUrl('jih', path)
      await setCentreModules(app, db, CENTRE_IDS.jih, { moduleReservations: false, moduleBenefitCards: false })

      const noTag = await api().get(jih('/inventory-no-tag'))
      expect({ status: noTag.status, message: (noTag.body as { message: string }).message }).toEqual({
        status: 403,
        message: 'The route declares no module rule.',
      })
      const refused = { statusCode: 404, code: 'MODULE_OFF', message: 'This is not available at this centre.' }
      await api().get(jih('/inventory-tag-override/class')).expect(404, refused)
      await api().get(jih('/inventory-tag-override/core')).expect(200)
      await api().get('/inventory-tag-no-centre').expect(404, refused)
    } finally {
      await app.close()
    }
  })

  it('reports undeclared, unscoped staff or optional sign-in, scoped or misplaced platform, and non-platform routes under /platform', async () => {
    const app = await createTestApp({ imports: [InventoryProbeModule] })
    try {
      const routes = inventory(app)
      expect(routes).toEqual(
        expect.arrayContaining([{ route: 'GET /inventory-optional-sign-in', access: 'optionalSignIn', modules: CORE }]),
      )
      expect(problems(routes)).toEqual([
        { route: 'GET /customers/:customerId/card', access: 'staff', problem: 'pinned support route without support' },
        { route: 'GET /inventory-inherited/inherited', access: 'none', problem: 'undeclared' },
        { route: 'GET /inventory-kiosk', access: 'kiosk', problem: 'kiosk route not pinned' },
        {
          route: 'GET /inventory-kiosk/unscoped',
          access: 'kiosk',
          problem: 'kiosk route without a required centre',
        },
        { route: 'GET /inventory-no-tag', access: 'public', problem: 'no module tag' },
        {
          route: 'GET /inventory-optional-sign-in/unscoped',
          access: 'optionalSignIn',
          modules: CORE,
          problem: 'optional sign-in route without a required centre',
        },
        {
          route: 'GET /inventory-platform-elsewhere',
          access: 'platformAdmin',
          problem: 'platform route outside /platform',
        },
        {
          route: 'GET /inventory-scoped-platform',
          access: 'platformAdmin',
          problem: 'platform route with a centre scope',
        },
        {
          route: 'GET /inventory-scoped-platform/optional',
          access: 'platformAdmin',
          problem: 'platform route with a centre scope',
        },
        {
          route: 'GET /inventory-tag-no-centre',
          access: 'public',
          modules: { kind: 'all', modules: [CentreModuleEnum.RESERVATIONS] },
          problem: 'module tag without a required centre',
        },
        { route: 'GET /inventory-undeclared', access: 'none', problem: 'undeclared' },
        { route: 'GET /inventory-unscoped-staff', access: 'staff', problem: 'staff route without a required centre' },
        {
          route: 'GET /platform/inventory-probe/public',
          access: 'public',
          modules: CORE,
          problem: 'non-platform route under /platform',
        },
        { route: 'PATCH /customers/:customerId', access: 'staff', support: true, problem: 'support route not pinned' },
        { route: 'POST /self-check-in', access: 'staff', problem: 'pinned kiosk route without kiosk access' },
      ])
    } finally {
      await app.close()
    }
  })
})

/** `<Controller>.<handler>` of every route that still answers on a suspended centre (PLT-2, design §5). */
function availableWhenSuspended(app: INestApplication): string[] {
  const reflector = app.get(Reflector)
  const scanner = new MetadataScanner()
  const handlers: string[] = []
  for (const module of app.get(ModulesContainer).values()) {
    for (const { metatype } of module.controllers.values()) {
      if (!metatype) continue
      const prototype = metatype.prototype as Record<string, unknown>
      for (const name of scanner.getAllMethodNames(prototype)) {
        const handler = prototype[name]
        if (typeof handler !== 'function' || Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue
        if (isAvailableWhenSuspendedOf(reflector, [handler, metatype])) handlers.push(`${metatype.name}.${name}`)
      }
    }
  }
  return handlers.sort()
}

describe('The import tool has no route (data migration design §2.1, §17.3)', () => {
  it('nothing under import, and nothing that names prelive', async () => {
    const app = await createTestApp()
    try {
      const names = inventory(app).map(({ route }) => route)
      expect(names.length).toBeGreaterThan(0)
      // A segment starting with "import" is the tool's; "imported" names an imported holding the desk ends (staff, audited)
      // or the imported documents listed beside the native ones (the customer's own, and staff on a customer's card).
      expect(names.filter((route) => /\/import(?!ed(\/|$))|prelive/i.test(route))).toEqual([])
      expect(names.filter((route) => /\/imported(\/|$)/.test(route))).toEqual([
        'GET /customers/:customerId/billing-documents/imported',
        'GET /me/billing-documents/imported',
        'GET /reception/vouchers/imported',
        'POST /reception/memberships/:membershipId/void/imported',
        'POST /reception/passes/:passId/void/imported',
        'POST /reception/vouchers/:voucherId/void/imported',
      ])
    } finally {
      await app.close()
    }
  })
})

describe('Suspension allowlist (ADR-0033 draft)', () => {
  it('pins the routes that answer on a suspended centre: the centre context (JSON and .js), public files, the push', async () => {
    const app = await createTestApp()
    try {
      expect(availableWhenSuspended(app)).toEqual([
        'CentreContextController.get',
        'CentreContextController.getScript',
        'ComgateNotifyController.receive',
        'FilesController.get',
      ])
    } finally {
      await app.close()
    }
  })
})
