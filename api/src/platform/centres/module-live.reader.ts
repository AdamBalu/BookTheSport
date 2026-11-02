import { Inject, Injectable } from '@nestjs/common'

import { LocalDate, todayIn } from '../../catalogue/availability/local-time'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { MODULE_LIVE_SOURCES, ModuleLiveItem, ModuleLiveSource, TenantTx } from './module-live.port'

/** The tenant step that asks the sources (§5). Never inside another step, as `TenantDb` holds. */
@Injectable()
export class ModuleLiveReader {
  constructor(
    private readonly tenantDb: TenantDb,
    @Inject(MODULE_LIVE_SOURCES) private readonly sources: readonly ModuleLiveSource[],
  ) {}

  /** What one module has live at this centre: what refuses switching it off. */
  moduleLiveOf(centreId: string, module: CentreModuleEnum): Promise<ModuleLiveItem[]> {
    return this.step(centreId, (tx, now, today) => this.read(tx, module, now, today))
  }

  /** Every module's in one snapshot, for the console's read; a module with no source has nothing live (§2, 22, 23). */
  everyModuleLiveOf(centreId: string): Promise<Map<CentreModuleEnum, ModuleLiveItem[]>> {
    return this.step(centreId, async (tx, now, today) => {
      const live = new Map<CentreModuleEnum, ModuleLiveItem[]>()
      for (const module of Object.values(CentreModuleEnum)) live.set(module, await this.read(tx, module, now, today))
      return live
    })
  }

  private step<T>(centreId: string, fn: (tx: TenantTx, now: Date, today: LocalDate) => Promise<T>): Promise<T> {
    return this.tenantDb.run(centreId, async (tx) => {
      const { timezone } = await tx.centre.findUniqueOrThrow({ where: { id: centreId }, select: { timezone: true } })
      const now = new Date()
      return fn(tx, now, todayIn(timezone, now))
    })
  }

  private async read(tx: TenantTx, module: CentreModuleEnum, now: Date, today: LocalDate): Promise<ModuleLiveItem[]> {
    const items: ModuleLiveItem[] = []
    for (const source of this.sources) {
      if (source.module === module) items.push(...(await source.live(tx, now, today)))
    }
    return items
  }
}
