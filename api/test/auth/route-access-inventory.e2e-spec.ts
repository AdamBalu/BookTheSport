import { Controller, Get, INestApplication, Module, RequestMethod } from '@nestjs/common'
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants'
import { ModulesContainer, Reflector } from '@nestjs/core'

import { Access } from '../../src/auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { getRouteAccess } from '../../src/auth/route-access'
import { CentreScope, getCentreScopeOf } from '../../src/tenancy/centre-scope.decorator'
import { createTestApp } from '../create-app'

interface RouteEntry {
  route: string
  access: 'public' | 'signedIn' | 'staff' | 'none'
  /** A declaration the guards would deny or that cannot work; the app must have none. */
  problem?: 'undeclared' | 'staff route without a required centre'
}

type ControllerClass = new (...args: never[]) => object

/** Every method name on the prototype chain, own ones first (an inherited handler is a route too). */
function methodNames(controller: ControllerClass): string[] {
  const names = new Set<string>()
  for (
    let proto: unknown = controller.prototype;
    proto && proto !== Object.prototype;
    proto = Object.getPrototypeOf(proto)
  ) {
    for (const name of Object.getOwnPropertyNames(proto)) if (name !== 'constructor') names.add(name)
  }
  return [...names]
}

/** Every route of the app with what it declares, resolved exactly as JwtAuthGuard and AccessGuard resolve it. */
function inventory(app: INestApplication): RouteEntry[] {
  const reflector = app.get(Reflector)
  const routes: RouteEntry[] = []
  for (const module of app.get(ModulesContainer).values()) {
    for (const wrapper of module.controllers.values()) {
      const controller = wrapper.metatype as ControllerClass | null
      if (!controller) continue
      const prefix = String(Reflect.getMetadata(PATH_METADATA, controller) ?? '')
      for (const name of methodNames(controller)) {
        const handler: unknown = Reflect.get(controller.prototype, name)
        if (typeof handler !== 'function' || Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue
        const targets = [handler, controller]
        const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod]
        const path = String(Reflect.getMetadata(PATH_METADATA, handler))
        const route = `${method} /${[prefix, path].filter((p) => p && p !== '/').join('/')}`
        const access = getRouteAccess(reflector, targets)
        if (!access) {
          routes.push({ route, access: 'none', problem: 'undeclared' })
        } else if (access.kind === 'staff' && getCentreScopeOf(reflector, targets) !== 'required') {
          routes.push({ route, access: access.kind, problem: 'staff route without a required centre' })
        } else {
          routes.push({ route, access: access.kind })
        }
      }
    }
  }
  return routes.sort((a, b) => a.route.localeCompare(b.route))
}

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

@Module({ controllers: [UndeclaredController, InheritingController, UnscopedStaffController] })
class InventoryProbeModule {}

const problems = (routes: RouteEntry[]) => routes.filter((r) => r.problem)

describe('Route access inventory (ADR-0016 draft: deny by default)', () => {
  it('every route of the app declares @Public() or Access.*, staff routes with a required centre', async () => {
    const app = await createTestApp()
    try {
      const routes = inventory(app)
      expect(routes).toEqual(
        expect.arrayContaining([
          { route: 'GET /health', access: 'public' },
          { route: 'GET /centre-context', access: 'public' },
        ]),
      )
      expect(problems(routes)).toEqual([])
    } finally {
      await app.close()
    }
  })

  it('reports undeclared routes (inherited ones included) and staff routes without a required centre', async () => {
    const app = await createTestApp({ imports: [InventoryProbeModule] })
    try {
      expect(problems(inventory(app))).toEqual([
        { route: 'GET /inventory-inherited/inherited', access: 'none', problem: 'undeclared' },
        { route: 'GET /inventory-undeclared', access: 'none', problem: 'undeclared' },
        { route: 'GET /inventory-unscoped-staff', access: 'staff', problem: 'staff route without a required centre' },
      ])
    } finally {
      await app.close()
    }
  })
})
