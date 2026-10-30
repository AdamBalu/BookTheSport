import { Controller, Get, Module } from '@nestjs/common'

import { Access } from '../../src/auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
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

@Module({
  controllers: [UndeclaredController, InheritingController, UnscopedStaffController, ScopedPlatformController],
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
          { route: 'GET /platform/me', access: 'platformAdmin' },
        ]),
      )
      expect(problems(routes)).toEqual([])
    } finally {
      await app.close()
    }
  })

  it('reports undeclared routes, staff routes without a required centre and platform routes with a scope', async () => {
    const app = await createTestApp({ imports: [InventoryProbeModule] })
    try {
      expect(problems(inventory(app))).toEqual([
        { route: 'GET /inventory-inherited/inherited', access: 'none', problem: 'undeclared' },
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
      ])
    } finally {
      await app.close()
    }
  })
})
