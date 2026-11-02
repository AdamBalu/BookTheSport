import { HttpStatus, Injectable } from '@nestjs/common'

import { Prisma } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import {
  CentreModuleEnum,
  CentreModuleSet,
  dependantsOn,
  MODULE_COLUMNS_SELECT,
  moduleColumnsOf,
  moduleSetOf,
  modulesOffOf,
  violatesRules,
} from '../../tenancy/centre-modules'
import { CentreResolver } from '../../tenancy/centre-resolver.service'
import { PlatformDb, PlatformTx } from '../db/platform-db.service'
import { PlatformActor } from '../platform-actor.service'
import { PlatformCentreModulesDto } from './centre-modules.dto'
import { CentreModulesMapper } from './centre-modules.mapper'
import { ModuleLiveItem } from './module-live.port'
import { ModuleLiveReader } from './module-live.reader'

const MODULE_CENTRE_SELECT = {
  slug: true,
  customDomain: true,
  ...MODULE_COLUMNS_SELECT,
} as const satisfies Prisma.CentreSelect

interface ModuleSwitch {
  centreId: string
  module: CentreModuleEnum
  enabled: boolean
  actorId: string
}

const moduleLive = (items: readonly ModuleLiveItem[]) =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.MODULE_LIVE,
    'This module still has something live at this centre.',
    items.map(({ kind, count }) => (count === null ? kind : `${kind}:${String(count)}`)),
  )

/** Rule 1, then rule 2 (§3), for the set a switch would leave. `details` names what has to move first. */
const checkRules = (next: CentreModuleSet, module: CentreModuleEnum): void => {
  const { core, needs } = violatesRules(next)
  if (core) {
    throw new AppException(
      HttpStatus.CONFLICT,
      ErrorCodeEnum.MODULE_CORE_REQUIRED,
      'A centre keeps reservations or passes on.',
    )
  }
  if (needs.length > 0) {
    throw new AppException(
      HttpStatus.CONFLICT,
      ErrorCodeEnum.MODULE_NEEDS,
      'This module depends on another one.',
      next[module] ? needs : dependantsOn(next, module),
    )
  }
}

/**
 * Centre modules design §5, §10. Switching off is a sequence of steps, never one inside another: the rules, the readers
 * in a tenant step, then the write in a platform step, so a booking can land between them and the console reports it
 * (`live` on a module that is off). This write changes the flags and nothing else, so switching back on restores
 * everything by construction (§2, 17). Other replicas follow within the resolver's 60 s, as a suspension does.
 */
@Injectable()
export class CentreModulesService {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly actor: PlatformActor,
    private readonly resolver: CentreResolver,
    private readonly audit: AuditService,
    private readonly live: ModuleLiveReader,
    private readonly mapper: CentreModulesMapper,
  ) {}

  async get(centreId: string): Promise<PlatformCentreModulesDto> {
    const centre = await this.platformDb.run((tx) => this.centreOf(tx, centreId))
    return this.answer(centreId, moduleSetOf(centre))
  }

  async put(centreId: string, module: CentreModuleEnum, enabled: boolean): Promise<PlatformCentreModulesDto> {
    const actorId = await this.actor.accountId()
    const centre = await this.platformDb.run((tx) => this.centreOf(tx, centreId))
    const current = moduleSetOf(centre)
    if (current[module] === enabled) return this.answer(centreId, current)
    checkRules({ ...current, [module]: enabled }, module)
    if (!enabled) {
      const live = await this.live.moduleLiveOf(centreId, module)
      if (live.length > 0) throw moduleLive(live)
    }
    const written = await this.platformDb.run((tx) => this.write(tx, { centreId, module, enabled, actorId }))
    // After the commit: a lookup between an earlier invalidation and the commit would cache the old set again.
    this.resolver.invalidateCentre(centre)
    return this.answer(centreId, written)
  }

  /**
   * Under the row's lock, so two switches at one centre go one after the other: the rules run again against what is
   * there now, as the second of two would otherwise reach the CHECKs, and the audit's old set is the one this call
   * changes. The same value by now is no write and no entry.
   */
  private async write(tx: PlatformTx, { centreId, module, enabled, actorId }: ModuleSwitch): Promise<CentreModuleSet> {
    await tx.$queryRaw`SELECT id FROM centre WHERE id = ${centreId}::uuid FOR UPDATE`
    const current = moduleSetOf(await this.centreOf(tx, centreId))
    if (current[module] === enabled) return current
    const next = { ...current, [module]: enabled }
    checkRules(next, module)
    await tx.centre.update({ where: { id: centreId }, data: { ...moduleColumnsOf(next), updatedBy: actorId } })
    // One key holding the whole set, as the audit keeps only the keys that changed: both sets stay in the one entry.
    await this.audit.recordPlatform(
      tx,
      {
        entityType: 'Centre',
        entityId: centreId,
        oldValues: { modulesOff: modulesOffOf(current) },
        newValues: { modulesOff: modulesOffOf(next) },
      },
      actorId,
    )
    return next
  }

  private centreOf(tx: PlatformTx, centreId: string) {
    return tx.centre.findUniqueOrThrow({ where: { id: centreId, deletedAt: null }, select: MODULE_CENTRE_SELECT })
  }

  private async answer(centreId: string, set: CentreModuleSet): Promise<PlatformCentreModulesDto> {
    return this.mapper.mapCentreModulesToDto(set, { live: await this.live.everyModuleLiveOf(centreId) })
  }
}
