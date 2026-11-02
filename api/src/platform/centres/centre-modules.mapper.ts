import { Injectable } from '@nestjs/common'

import { CentreModuleEnum, CentreModuleSet, moduleBlock } from '../../tenancy/centre-modules'
import { PlatformCentreModulesDto } from './centre-modules.dto'
import { ModuleLiveItem } from './module-live.port'

@Injectable()
export class CentreModulesMapper {
  mapCentreModulesToDto(
    set: CentreModuleSet,
    extra: { live: ReadonlyMap<CentreModuleEnum, ModuleLiveItem[]> },
  ): PlatformCentreModulesDto {
    return {
      modules: Object.values(CentreModuleEnum).map((module) => ({
        module,
        enabled: set[module],
        ...moduleBlock(set, module),
        live: extra.live.get(module) ?? [],
      })),
    }
  }
}
