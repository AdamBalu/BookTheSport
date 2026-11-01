import { Controller, Get, INestApplication, Module, Patch, Post } from '@nestjs/common'
import { PATH_METADATA } from '@nestjs/common/constants'
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core'

import { Public } from '../../src/auth/authentication/public.decorator'
import { Access } from '../../src/auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { KIOSK_ROUTES, SUPPORT_ROUTES } from '../../src/auth/route-access'
import { PLATFORM_TAG } from '../../src/platform/config'
import { isAvailableWhenSuspendedOf } from '../../src/tenancy/available-when-suspended.decorator'
import { CentreScope } from '../../src/tenancy/centre-scope.decorator'
import { createTestApp } from '../create-app'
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

@Module({
  controllers: [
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

describe('Route access inventory (ADR-0016 draft: deny by default)', () => {
  it('every route of the app declares @Public() or Access.*, staff with a required centre, platform with none', async () => {
    const app = await createTestApp()
    try {
      const routes = inventory(app)
      expect(routes).toEqual(
        expect.arrayContaining([
          { route: 'GET /health', access: 'public' },
          { route: 'GET /centre-context', access: 'public' },
          { route: 'POST /payments/comgate/notify', access: 'public' },
          { route: 'GET /platform/me', access: 'platformAdmin' },
          { route: 'GET /platform/centres', access: 'platformAdmin' },
          { route: 'POST /platform/centres/:centreId/admin-invitation', access: 'platformAdmin' },
          { route: 'POST /platform/centres/:centreId/admin-two-factor-reset', access: 'platformAdmin' },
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
      expect(routes.filter((r) => r.access === 'kiosk')).toEqual([{ route: 'POST /self-check-in', access: 'kiosk' }])
      // Benefit-cards design §4.1: the provider routes are staff routes, and none of them declares support.
      expect(routes.filter((r) => r.route.includes('/benefit-providers'))).toEqual([
        { route: 'GET /benefit-providers', access: 'staff' },
        { route: 'PATCH /benefit-providers/:providerId', access: 'staff' },
        { route: 'POST /benefit-providers', access: 'staff' },
        { route: 'PUT /benefit-providers/:providerId/coverage/:activityId', access: 'staff' },
      ])
    } finally {
      await app.close()
    }
  })

  it('reports undeclared, unscoped staff or optional sign-in, scoped or misplaced platform, and non-platform routes under /platform', async () => {
    const app = await createTestApp({ imports: [InventoryProbeModule] })
    try {
      const routes = inventory(app)
      expect(routes).toEqual(
        expect.arrayContaining([{ route: 'GET /inventory-optional-sign-in', access: 'optionalSignIn' }]),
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
        {
          route: 'GET /inventory-optional-sign-in/unscoped',
          access: 'optionalSignIn',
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
        { route: 'GET /inventory-undeclared', access: 'none', problem: 'undeclared' },
        { route: 'GET /inventory-unscoped-staff', access: 'staff', problem: 'staff route without a required centre' },
        {
          route: 'GET /platform/inventory-probe/public',
          access: 'public',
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
      expect(names.filter((route) => /import|prelive/i.test(route))).toEqual([])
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
