import { Injectable } from '@nestjs/common'

import { Activity, BenefitCoverage, BenefitProvider, Prisma } from '../../../generated/prisma'
import {
  BenefitProviderDto,
  BenefitProvidersDto,
  CreateBenefitProviderDto,
  UpdateBenefitProviderDto,
} from './benefit-providers.dto'

interface BenefitProviderExtra {
  coverage: Pick<BenefitCoverage, 'activityId' | 'minutesPerCard'>[]
}

interface BenefitProvidersExtra {
  activities: Pick<Activity, 'id' | 'name'>[]
  checkInOff: boolean
}

interface BenefitProviderCreateExtra {
  centreId: string
  updatedBy: string
}

/** What an admin edits on a provider. */
export type BenefitProviderFields = Pick<BenefitProvider, 'name' | 'mark' | 'enabled'>

@Injectable()
export class BenefitProvidersMapper {
  toDto(row: BenefitProvider, extra: BenefitProviderExtra): BenefitProviderDto {
    return {
      id: row.id,
      name: row.name,
      mark: row.mark,
      enabled: row.enabled,
      coverage: extra.coverage.map(({ activityId, minutesPerCard }) => ({ activityId, minutesPerCard })),
    }
  }

  toListDto(rows: (BenefitProvider & BenefitProviderExtra)[], extra: BenefitProvidersExtra): BenefitProvidersDto {
    return {
      providers: rows.map((row) => this.toDto(row, { coverage: row.coverage })),
      activities: extra.activities.map(({ id, name }) => ({ id, name })),
      checkInOff: extra.checkInOff,
    }
  }

  /** Created disabled (design §4.2). */
  createProviderFromDto(
    dto: CreateBenefitProviderDto,
    extra: BenefitProviderCreateExtra,
  ): Prisma.BenefitProviderUncheckedCreateInput {
    return { centreId: extra.centreId, name: dto.name, mark: dto.mark, enabled: false, updatedBy: extra.updatedBy }
  }

  /** The provider's fields with the request's keys applied. */
  patchProviderFromDto(dto: UpdateBenefitProviderDto, row: BenefitProvider): BenefitProviderFields {
    return { name: dto.name ?? row.name, mark: dto.mark ?? row.mark, enabled: dto.enabled ?? row.enabled }
  }
}
