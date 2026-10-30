import { Injectable } from '@nestjs/common'

import { ClosureReasonKind, Prisma, ResourceClosure } from '../../../generated/prisma'
import { ResourceClosureDto, SaveResourceClosureDto } from './resource-closures.dto'
import { ClosureReasonKindEnum } from './resource-closures.enum'

/** The closure's instants as the centre's wall clock shows them (computed by the service in `local-time.ts`). */
export interface ClosureLocalParts {
  startsOn: string
  startsAtMinute: number
  endsOn: string
  endsAtMinute: number
}

export interface ResourceClosureExtra {
  affectedBookingCount: number
  local: ClosureLocalParts
}

/** The instants the service converted the local parts to. */
interface ClosureInstants {
  startsAt: Date
  endsAt: Date
}

/** The audited columns of a closure (design §4). */
export interface ResourceClosureAudit {
  resourceId: string
  startsAt: string
  endsAt: string
  reasonKind: ClosureReasonKind
  reason: string
}

/** Every written column but the centre: a create adds `centreId`, an update replaces them all. */
type ResourceClosureColumns = Omit<Prisma.ResourceClosureUncheckedCreateInput, 'centreId'>

const REASON_KINDS: Record<ClosureReasonKind, ClosureReasonKindEnum> = {
  [ClosureReasonKind.repair]: ClosureReasonKindEnum.REPAIR,
  [ClosureReasonKind.tournament]: ClosureReasonKindEnum.TOURNAMENT,
  [ClosureReasonKind.other]: ClosureReasonKindEnum.OTHER,
}

const CLOSURE_REASON_KINDS: Record<ClosureReasonKindEnum, ClosureReasonKind> = {
  [ClosureReasonKindEnum.REPAIR]: ClosureReasonKind.repair,
  [ClosureReasonKindEnum.TOURNAMENT]: ClosureReasonKind.tournament,
  [ClosureReasonKindEnum.OTHER]: ClosureReasonKind.other,
}

@Injectable()
export class ResourceClosuresMapper {
  mapResourceClosureToDto(closure: ResourceClosure, extra: ResourceClosureExtra): ResourceClosureDto {
    return {
      id: closure.id,
      resourceId: closure.resourceId,
      startsAt: closure.startsAt,
      endsAt: closure.endsAt,
      ...extra.local,
      reasonKind: REASON_KINDS[closure.reasonKind],
      reason: closure.reason,
      affectedBookingCount: extra.affectedBookingCount,
    }
  }

  mapResourceClosureToAudit(closure: Pick<ResourceClosure, keyof ResourceClosureAudit>): ResourceClosureAudit {
    return {
      resourceId: closure.resourceId,
      startsAt: closure.startsAt.toISOString(),
      endsAt: closure.endsAt.toISOString(),
      reasonKind: closure.reasonKind,
      reason: closure.reason,
    }
  }

  mapClosureReasonKindFromDto(reasonKind: ClosureReasonKindEnum): ClosureReasonKind {
    return CLOSURE_REASON_KINDS[reasonKind]
  }

  createResourceClosureFromDto(
    dto: SaveResourceClosureDto,
    extra: ClosureInstants & { centreId: string; updatedBy: string },
  ): Prisma.ResourceClosureUncheckedCreateInput {
    return { centreId: extra.centreId, ...this.mutateResourceClosureFromDto(dto, extra) }
  }

  /** A full replacement (`PATCH` carries every field). */
  mutateResourceClosureFromDto(
    dto: SaveResourceClosureDto,
    extra: ClosureInstants & { updatedBy: string },
  ): ResourceClosureColumns {
    return {
      resourceId: dto.resourceId,
      startsAt: extra.startsAt,
      endsAt: extra.endsAt,
      reasonKind: CLOSURE_REASON_KINDS[dto.reasonKind],
      reason: dto.reason,
      updatedBy: extra.updatedBy,
    }
  }
}
