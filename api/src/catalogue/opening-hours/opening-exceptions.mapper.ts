import { Injectable } from '@nestjs/common'

import { OpeningException, OpeningExceptionKind, Prisma } from '../../../generated/prisma'
import { fromLocalDate, toLocalDate } from '../availability/local-time'
import { OpeningExceptionDto, SaveOpeningExceptionDto } from './opening-exceptions.dto'
import { OpeningExceptionKindEnum } from './opening-exceptions.enum'

interface OpeningExceptionExtra {
  centreId: string
  updatedBy: string
}

/** The audited columns of an exception (design §4), dates as local `YYYY-MM-DD`. */
export interface OpeningExceptionAudit {
  resourceId: string | null
  kind: OpeningExceptionKind
  dateFrom: string
  dateTo: string
  opensMinute: number | null
  closesMinute: number | null
  reason: string
}

/** Every written column but the centre: a create adds `centreId`, an update replaces them all. */
type OpeningExceptionColumns = Omit<Prisma.OpeningExceptionUncheckedCreateInput, 'centreId'>

const KINDS: Record<OpeningExceptionKind, OpeningExceptionKindEnum> = {
  [OpeningExceptionKind.public_holiday]: OpeningExceptionKindEnum.PUBLIC_HOLIDAY,
  [OpeningExceptionKind.closed_day]: OpeningExceptionKindEnum.CLOSED_DAY,
  [OpeningExceptionKind.changed_hours]: OpeningExceptionKindEnum.CHANGED_HOURS,
}

const EXCEPTION_KINDS: Record<OpeningExceptionKindEnum, OpeningExceptionKind> = {
  [OpeningExceptionKindEnum.PUBLIC_HOLIDAY]: OpeningExceptionKind.public_holiday,
  [OpeningExceptionKindEnum.CLOSED_DAY]: OpeningExceptionKind.closed_day,
  [OpeningExceptionKindEnum.CHANGED_HOURS]: OpeningExceptionKind.changed_hours,
}

@Injectable()
export class OpeningExceptionsMapper {
  mapOpeningExceptionToDto(exception: OpeningException): OpeningExceptionDto {
    const { opensMinute, closesMinute } = exception
    return {
      id: exception.id,
      resourceId: exception.resourceId,
      kind: KINDS[exception.kind],
      dateFrom: toLocalDate(exception.dateFrom),
      dateTo: toLocalDate(exception.dateTo),
      range: opensMinute !== null && closesMinute !== null ? { opensMinute, closesMinute } : null,
      reason: exception.reason,
    }
  }

  mapArrayOpeningExceptionToDto(exceptions: OpeningException[]): OpeningExceptionDto[] {
    return exceptions.map((exception) => this.mapOpeningExceptionToDto(exception))
  }

  mapOpeningExceptionToAudit(exception: OpeningException): OpeningExceptionAudit {
    return {
      resourceId: exception.resourceId,
      kind: exception.kind,
      dateFrom: toLocalDate(exception.dateFrom),
      dateTo: toLocalDate(exception.dateTo),
      opensMinute: exception.opensMinute,
      closesMinute: exception.closesMinute,
      reason: exception.reason,
    }
  }

  mapSaveOpeningExceptionToAudit(dto: SaveOpeningExceptionDto): OpeningExceptionAudit {
    return {
      resourceId: dto.resourceId,
      kind: EXCEPTION_KINDS[dto.kind],
      dateFrom: dto.dateFrom,
      dateTo: dto.dateTo,
      opensMinute: dto.range?.opensMinute ?? null,
      closesMinute: dto.range?.closesMinute ?? null,
      reason: dto.reason,
    }
  }

  createOpeningExceptionFromDto(
    dto: SaveOpeningExceptionDto,
    extra: OpeningExceptionExtra,
  ): Prisma.OpeningExceptionUncheckedCreateInput {
    return { centreId: extra.centreId, ...this.mutateOpeningExceptionFromDto(dto, extra) }
  }

  /** A full replacement (`PATCH` carries every field). */
  mutateOpeningExceptionFromDto(
    dto: SaveOpeningExceptionDto,
    extra: Pick<OpeningExceptionExtra, 'updatedBy'>,
  ): OpeningExceptionColumns {
    return {
      resourceId: dto.resourceId,
      kind: EXCEPTION_KINDS[dto.kind],
      dateFrom: fromLocalDate(dto.dateFrom),
      dateTo: fromLocalDate(dto.dateTo),
      opensMinute: dto.range?.opensMinute ?? null,
      closesMinute: dto.range?.closesMinute ?? null,
      reason: dto.reason,
      updatedBy: extra.updatedBy,
    }
  }
}
