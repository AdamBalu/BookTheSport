import { Controller, Get, INestApplication, Module, RequestMethod } from '@nestjs/common'
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants'
import { ModulesContainer } from '@nestjs/core'

import { IS_PUBLIC_KEY } from '../../src/auth/authentication/public.decorator'
import { ACCESS_KEY } from '../../src/auth/authorization/access.decorator'
import { createTestApp } from '../create-app'

interface RouteAccess {
  route: string
  access: 'public' | 'declared' | 'none'
}

/** Every route handler of the app with what it declares (handler first, then class, like the guards read it). */
function inventory(app: INestApplication): RouteAccess[] {
  const routes: RouteAccess[] = []
  for (const module of app.get(ModulesContainer).values()) {
    for (const wrapper of module.controllers.values()) {
      const controller = wrapper.metatype as (new (...args: never[]) => object) | null
      if (!controller) continue
      const prefix = String(Reflect.getMetadata(PATH_METADATA, controller) ?? '')
      for (const name of Object.getOwnPropertyNames(controller.prototype).filter((n) => n !== 'constructor')) {
        const handler: unknown = Reflect.get(controller.prototype, name)
        if (typeof handler !== 'function' || Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue
        const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod]
        const path = String(Reflect.getMetadata(PATH_METADATA, handler))
        const declared = (key: string) =>
          Reflect.getMetadata(key, handler) !== undefined || Reflect.getMetadata(key, controller) !== undefined
        const access = declared(IS_PUBLIC_KEY) ? 'public' : declared(ACCESS_KEY) ? 'declared' : 'none'
        routes.push({ route: `${method} /${[prefix, path].filter((p) => p && p !== '/').join('/')}`, access })
      }
    }
  }
  return routes.sort((a, b) => a.route.localeCompare(b.route))
}

/** Spec-local: proves the inventory catches an undeclared route. */
@Controller('inventory-probe')
class UndeclaredController {
  @Get()
  get(): string {
    return 'reached'
  }
}

@Module({ controllers: [UndeclaredController] })
class UndeclaredModule {}

describe('Route access inventory (ADR-0016 draft: deny by default)', () => {
  it('every route of the app declares @Public() or Access.*', async () => {
    const app = await createTestApp()
    try {
      const routes = inventory(app)
      expect(routes).toEqual(
        expect.arrayContaining([
          { route: 'GET /health', access: 'public' },
          { route: 'GET /centre-context', access: 'public' },
        ]),
      )
      expect(routes.filter((r) => r.access === 'none')).toEqual([])
    } finally {
      await app.close()
    }
  })

  it('reports a route that declares neither', async () => {
    const app = await createTestApp({ imports: [UndeclaredModule] })
    try {
      expect(inventory(app).filter((r) => r.access === 'none')).toEqual([
        { route: 'GET /inventory-probe', access: 'none' },
      ])
    } finally {
      await app.close()
    }
  })
})
