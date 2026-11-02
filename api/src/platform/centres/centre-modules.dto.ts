import { ApiProperty } from '@nestjs/swagger'
import { IsBoolean } from 'class-validator'

import { CentreModuleEnum, ModuleBlockReasonEnum } from '../../tenancy/centre-modules'
import { ModuleLiveKindEnum } from './module-live.port'

/** `PUT /platform/centres/{centreId}/modules/{module}`: one module, so a switch's autosave has one writer (§10). */
export class PutCentreModuleReqDto {
  @ApiProperty()
  @IsBoolean()
  enabled: boolean
}

export class ModuleLiveItemDto {
  @ApiProperty({ enum: ModuleLiveKindEnum, enumName: 'ModuleLiveKind' })
  kind: ModuleLiveKindEnum

  /** Null where no count applies. An aggregate: nothing about a person (XC-20). */
  @ApiProperty({ type: Number, nullable: true })
  count: number | null
}

export class PlatformCentreModuleDto {
  @ApiProperty({ enum: CentreModuleEnum, enumName: 'CentreModule' })
  module: CentreModuleEnum

  @ApiProperty()
  enabled: boolean

  /** Rule 2's parents that are off, its dependants that are on, or rule 1's other half; empty when free. */
  @ApiProperty({ enum: CentreModuleEnum, enumName: 'CentreModule', isArray: true })
  blockedBy: CentreModuleEnum[]

  @ApiProperty({ enum: ModuleBlockReasonEnum, enumName: 'ModuleBlockReason', nullable: true })
  blockReason: ModuleBlockReasonEnum | null

  /** Also on a module that is off: a booking can land in the 60 s the other replicas take to follow (§5). */
  @ApiProperty({ type: [ModuleLiveItemDto] })
  live: ModuleLiveItemDto[]
}

export class PlatformCentreModulesDto {
  /** Always eight, in the console's order (§3). */
  @ApiProperty({ type: [PlatformCentreModuleDto] })
  modules: PlatformCentreModuleDto[]
}
