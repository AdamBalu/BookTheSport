import { INestApplication, RequestMethod } from '@nestjs/common'
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants'
import { ModulesContainer, Reflector } from '@nestjs/core'

import { getRouteAccess, KIOSK_ROUTES, SUPPORT_ROUTES } from '../../src/auth/route-access'
import { PLATFORM_TAG } from '../../src/platform/config'
import { getCentreScopeOf } from '../../src/tenancy/centre-scope.decorator'
import { getModuleRequirement, ModuleRequirement } from '../../src/tenancy/needs.decorator'

export interface RouteEntry {
  /** `<METHOD> /<path>`, path parameters as declared (`:centreId`). */
  route: string
  access: 'public' | 'signedIn' | 'optionalSignIn' | 'staff' | 'platformAdmin' | 'kiosk' | 'none'
  /** `Access.staff(min, { support: true })` (XC-20). */
  support?: true
  /** What the centre must have (centre modules design §7.1); absent on a route with no tag, which is a problem. */
  modules?: ModuleRequirement
  /** A declaration the guards would deny or that cannot work; the app must have none. */
  problem?:
    | 'undeclared'
    | 'staff route without a required centre'
    | 'optional sign-in route without a required centre'
    | 'kiosk route without a required centre'
    | 'platform route with a centre scope'
    | 'non-platform route under /platform'
    | 'platform route outside /platform'
    | 'support route not pinned'
    | 'pinned support route without support'
    | 'kiosk route not pinned'
    | 'pinned kiosk route without kiosk access'
    | 'public money route not pinned'
    | 'no module tag'
    | 'module tag without a required centre'
}

/** Payments design §11.1: the only `@Public()` route that touches money; its own secret and source stand in for a token. */
const PUBLIC_MONEY_ROUTES: readonly string[] = ['POST /payments/comgate/notify']
const MONEY_PATH = /payment|refund|billing|wallet|credit/i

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

/**
 * What a declared route must also satisfy: staff and optional sign-in (customer-booking ADR draft C) need a required
 * centre, platform routes need none (design §2).
 */
function scopeProblem(access: RouteEntry['access'], scope: string): RouteEntry['problem'] {
  if (access === 'staff' && scope !== 'required') return 'staff route without a required centre'
  if (access === 'optionalSignIn' && scope !== 'required') return 'optional sign-in route without a required centre'
  if (access === 'platformAdmin' && scope !== 'none') return 'platform route with a centre scope'
  if (access === 'kiosk' && scope !== 'required') return 'kiosk route without a required centre'
  return undefined
}

/**
 * Design §2: `/platform` and everything under it is `Access.platformAdmin()`, and that access is used nowhere else.
 * Compared as Express matches a request (case-insensitive) after collapsing repeated slashes (T3a review), so
 * `//Platform/x` cannot slip past as a non-platform path.
 */
export function pathProblem(access: RouteEntry['access'], declared: string): RouteEntry['problem'] {
  const path = declared.replace(/\/{2,}/g, '/').toLowerCase()
  const underPlatform = path === `/${PLATFORM_TAG}` || path.startsWith(`/${PLATFORM_TAG}/`)
  if (underPlatform && access !== 'platformAdmin') return 'non-platform route under /platform'
  if (!underPlatform && access === 'platformAdmin') return 'platform route outside /platform'
  return undefined
}

/** XC-20: support only on the routes `SUPPORT_ROUTES` pins, and every pinned route that exists declares it. */
function supportProblem(route: string, support: boolean): RouteEntry['problem'] {
  const pinned = SUPPORT_ROUTES.includes(route)
  if (support && !pinned) return 'support route not pinned'
  if (!support && pinned) return 'pinned support route without support'
  return undefined
}

/** Check-in design §2.7: `Access.kiosk()` only on the routes `KIOSK_ROUTES` pins, and those declare nothing else. */
function kioskProblem(route: string, access: RouteEntry['access']): RouteEntry['problem'] {
  const pinned = KIOSK_ROUTES.includes(route)
  if (access === 'kiosk' && !pinned) return 'kiosk route not pinned'
  if (access !== 'kiosk' && pinned) return 'pinned kiosk route without kiosk access'
  return undefined
}

/** Anything public under a money path must be named here, so a second one can't arrive by a stray `@Public()`. */
function moneyProblem(route: string, access: RouteEntry['access']): RouteEntry['problem'] {
  return access === 'public' && MONEY_PATH.test(route) && !PUBLIC_MONEY_ROUTES.includes(route)
    ? 'public money route not pinned'
    : undefined
}

/** Centre modules design §7.4: `core` is declared, never assumed, and a module can only be off at a centre. */
function moduleProblem(modules: ModuleRequirement | undefined, scope: string): RouteEntry['problem'] {
  if (!modules) return 'no module tag'
  return modules.kind !== 'core' && scope !== 'required' ? 'module tag without a required centre' : undefined
}

/** Every route of the app with what it declares, resolved exactly as the guards resolve it. */
export function inventory(app: INestApplication): RouteEntry[] {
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
        const url = `/${[prefix, path].filter((p) => p && p !== '/').join('/')}`
        const route = `${method} ${url}`
        const access = getRouteAccess(reflector, targets)
        if (!access) {
          routes.push({ route, access: 'none', problem: 'undeclared' })
          continue
        }
        const support = access.kind === 'staff' && access.support === true
        const scope = getCentreScopeOf(reflector, targets)
        const modules = getModuleRequirement(reflector, targets)
        const problem =
          scopeProblem(access.kind, scope) ??
          pathProblem(access.kind, url) ??
          supportProblem(route, support) ??
          kioskProblem(route, access.kind) ??
          moneyProblem(route, access.kind) ??
          moduleProblem(modules, scope)
        routes.push({
          route,
          access: access.kind,
          ...(support ? { support: true as const } : {}),
          ...(modules ? { modules } : {}),
          ...(problem ? { problem } : {}),
        })
      }
    }
  }
  return routes.sort((a, b) => a.route.localeCompare(b.route))
}
