import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'

import { ErrorCodeEnum } from '../common/dto/error.dto'
import { AppException } from '../common/exceptions/app.exception'
import { CentreContextStore } from './centre-context.store'
import { CentreModuleSet } from './centre-modules'
import { getModuleRequirement, ModuleRequirement } from './needs.decorator'
import { moduleOff } from './require-module'

const isOpen = (requirement: Exclude<ModuleRequirement, { kind: 'core' }>, set: CentreModuleSet): boolean =>
  requirement.kind === 'all'
    ? requirement.modules.every((module) => set[module])
    : requirement.modules.some((module) => set[module])

/**
 * The fifth global guard, after `AccessGuard` (centre modules design §7.1): a route of a module this centre has off
 * answers 404 `MODULE_OFF`, so a caller who may not reach the route learns nothing about the module, and pipes never
 * run. Deny by default, as `AccessGuard` is: a route with no tag is refused, and the route inventory spec fails on it.
 * The flags come with the resolved centre: no database read here.
 */
@Injectable()
export class CentreModuleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly centres: CentreContextStore,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const requirement = getModuleRequirement(this.reflector, [context.getHandler(), context.getClass()])
    if (!requirement) {
      throw new AppException(HttpStatus.FORBIDDEN, ErrorCodeEnum.FORBIDDEN, 'The route declares no module rule.')
    }
    if (requirement.kind === 'core') return true
    const centre = this.centres.get()
    // Fail closed: the route inventory spec keeps a tag off a route with no required centre.
    if (!centre || !isOpen(requirement, centre.modules)) throw moduleOff()
    return true
  }
}
