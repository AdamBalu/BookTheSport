import { applyDecorators, SetMetadata } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { ApiNotFoundResponse } from '@nestjs/swagger'

import { ErrorDto } from '../common/dto/error.dto'
import { CentreModuleEnum } from './centre-modules'

const NEEDS_KEY = 'needsModules'

/** What `CentreModuleGuard` requires of a centre for a route. `core` is a declared decision, not a default. */
export type ModuleRequirement =
  | { kind: 'core' }
  | { kind: 'all'; modules: readonly CentreModuleEnum[] }
  | { kind: 'any'; modules: readonly CentreModuleEnum[] }

/** A route that can answer 404 `MODULE_OFF` says so in the contract, so the tag is the one place that documents it. */
const refusable = (requirement: ModuleRequirement) =>
  applyDecorators(SetMetadata(NEEDS_KEY, requirement), ApiNotFoundResponse({ type: ErrorDto }))

/** Class level with per-method override, like `Access` (centre modules design §7.1). */
export const Needs = {
  /** Every centre has this, whatever is switched off. */
  core: () => SetMetadata(NEEDS_KEY, { kind: 'core' } satisfies ModuleRequirement),
  /** Refused unless every listed module is on. */
  all: (...modules: CentreModuleEnum[]) => refusable({ kind: 'all', modules }),
  /** Refused only when every listed module is off. */
  any: (...modules: CentreModuleEnum[]) => refusable({ kind: 'any', modules }),
}

/** Handler first, then class; `undefined` = nothing declared: denied, and the route inventory spec fails. */
export const getModuleRequirement = (
  reflector: Reflector,
  targets: Parameters<Reflector['getAllAndOverride']>[1],
): ModuleRequirement | undefined => reflector.getAllAndOverride<ModuleRequirement | undefined>(NEEDS_KEY, targets)
