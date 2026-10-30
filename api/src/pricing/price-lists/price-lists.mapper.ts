import { Injectable } from '@nestjs/common'

import {
  ChargeUnit,
  CourtSurface,
  PriceCell,
  PriceList,
  PriceListStatus,
  PriceRow,
  PriceUnit,
  Prisma,
  Surcharge,
} from '../../../generated/prisma'
import { fromLocalDate, toLocalDate } from '../../catalogue/availability/local-time'
import {
  PriceCellDto,
  PriceListDto,
  PriceListSummaryDto,
  PriceRowDto,
  SavePriceListDto,
  SavePriceRowDto,
  SurchargeDto,
} from './price-lists.dto'
import { PriceListStatusEnum, PriceUnitEnum, SurchargeUnitEnum, SurfaceFilterEnum } from './price-lists.enum'

/** A list with its grid, as the detail, the audit and publish read it. */
export type PriceListWithGrid = PriceList & { rows: (PriceRow & { cells: PriceCell[] })[]; surcharges: Surcharge[] }

export interface PriceListExtra {
  supersededById: string | null
}

interface PriceListCreateExtra {
  centreId: string
  activityId: string
  supersedesId: string | null
  updatedBy: string
}

interface PriceListChildrenExtra {
  centreId: string
  priceListId: string
  updatedBy: string
  /** One generated id per body row, in body order: the cells reference them in the same `createMany`. */
  rowIds: string[]
}

export interface PriceListChildren {
  rows: Prisma.PriceRowCreateManyInput[]
  cells: Prisma.PriceCellCreateManyInput[]
  surcharges: Prisma.SurchargeCreateManyInput[]
}

/** The audited values of a list (ADR-0028): its header and its grid, rows in day-set order, cells by group. */
export type PriceListAudit = Record<string, unknown>

const STATUSES: Record<PriceListStatus, PriceListStatusEnum> = {
  [PriceListStatus.draft]: PriceListStatusEnum.DRAFT,
  [PriceListStatus.published]: PriceListStatusEnum.PUBLISHED,
  [PriceListStatus.archived]: PriceListStatusEnum.ARCHIVED,
}

const UNITS: Record<PriceUnit, PriceUnitEnum> = {
  [PriceUnit.per_hour]: PriceUnitEnum.PER_HOUR,
  [PriceUnit.per_slot]: PriceUnitEnum.PER_SLOT,
}

const PRICE_UNITS: Record<PriceUnitEnum, PriceUnit> = {
  [PriceUnitEnum.PER_HOUR]: PriceUnit.per_hour,
  [PriceUnitEnum.PER_SLOT]: PriceUnit.per_slot,
}

const CHARGE_UNITS: Record<ChargeUnit, SurchargeUnitEnum> = {
  [ChargeUnit.per_booking]: SurchargeUnitEnum.PER_BOOKING,
  [ChargeUnit.per_hour]: SurchargeUnitEnum.PER_HOUR,
}

const SURCHARGE_UNITS: Record<SurchargeUnitEnum, ChargeUnit> = {
  [SurchargeUnitEnum.PER_BOOKING]: ChargeUnit.per_booking,
  [SurchargeUnitEnum.PER_HOUR]: ChargeUnit.per_hour,
}

const SURFACE_FILTERS: Record<CourtSurface, SurfaceFilterEnum> = {
  [CourtSurface.clay]: SurfaceFilterEnum.CLAY,
  [CourtSurface.carpet]: SurfaceFilterEnum.CARPET,
  [CourtSurface.concrete]: SurfaceFilterEnum.CONCRETE,
  [CourtSurface.hard]: SurfaceFilterEnum.HARD,
  [CourtSurface.artificial_grass]: SurfaceFilterEnum.ARTIFICIAL_GRASS,
  [CourtSurface.wood]: SurfaceFilterEnum.WOOD,
  [CourtSurface.sand]: SurfaceFilterEnum.SAND,
  [CourtSurface.other]: SurfaceFilterEnum.OTHER,
}

const COURT_SURFACES: Record<SurfaceFilterEnum, CourtSurface> = {
  [SurfaceFilterEnum.CLAY]: CourtSurface.clay,
  [SurfaceFilterEnum.CARPET]: CourtSurface.carpet,
  [SurfaceFilterEnum.CONCRETE]: CourtSurface.concrete,
  [SurfaceFilterEnum.HARD]: CourtSurface.hard,
  [SurfaceFilterEnum.ARTIFICIAL_GRASS]: CourtSurface.artificial_grass,
  [SurfaceFilterEnum.WOOD]: CourtSurface.wood,
  [SurfaceFilterEnum.SAND]: CourtSurface.sand,
  [SurfaceFilterEnum.OTHER]: CourtSurface.other,
}

const surfaceToDto = (surface: CourtSurface | null): SurfaceFilterEnum | null =>
  surface === null ? null : SURFACE_FILTERS[surface]
const surfaceFromDto = (surface: SurfaceFilterEnum | null): CourtSurface | null =>
  surface === null ? null : COURT_SURFACES[surface]

const compareWeekdays = (a: readonly number[], b: readonly number[]): number => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff !== 0) return diff
  }
  return a.length - b.length
}

type BandKey = Pick<PriceRow, 'weekdays' | 'publicHoliday' | 'startMinute'>

/**
 * Day-set order: rows with weekdays first (Po–Pá before So–Ne), holiday-only rows last, then by start. Equal weekday
 * sets with and without the holiday flag are different day sets: the one without comes first.
 */
const byDaySet = (a: BandKey, b: BandKey): number =>
  Number(a.weekdays.length === 0) - Number(b.weekdays.length === 0) ||
  compareWeekdays(a.weekdays, b.weekdays) ||
  Number(a.publicHoliday) - Number(b.publicHoliday) ||
  a.startMinute - b.startMinute

const byGroup = (a: { groupId: string }, b: { groupId: string }): number => a.groupId.localeCompare(b.groupId)

const cellsToDto = (cells: readonly { groupId: string; amountMinor: number }[]): PriceCellDto[] =>
  [...cells].sort(byGroup).map(({ groupId, amountMinor }) => ({ groupId, amountMinor }))

const rowToAudit = (row: SavePriceRowDto) => ({
  weekdays: row.weekdays,
  publicHoliday: row.publicHoliday,
  startMinute: row.startMinute,
  endMinute: row.endMinute,
  cells: cellsToDto(row.cells),
})

/** The summary's fields as a plain object: the detail spreads them (a class instance must not be spread). */
const summaryOf = (
  list: PriceList,
  extra: PriceListExtra,
): { [K in keyof PriceListSummaryDto]: PriceListSummaryDto[K] } => ({
  id: list.id,
  activityId: list.activityId,
  name: list.name,
  status: STATUSES[list.status],
  supersedesId: list.supersedesId,
  supersededById: extra.supersededById,
  validFrom: toLocalDate(list.validFrom),
  validTo: list.validTo === null ? null : toLocalDate(list.validTo),
  unit: UNITS[list.unit],
  vatRateBp: list.vatRateBp,
  surfaceFilter: surfaceToDto(list.surfaceFilter),
  indoorFilter: list.indoorFilter,
})

@Injectable()
export class PriceListsMapper {
  mapPriceListToSummaryDto(list: PriceList, extra: PriceListExtra): PriceListSummaryDto {
    return summaryOf(list, extra)
  }

  mapArrayPriceListToSummaryDto(lists: PriceList[], extras: Map<string, PriceListExtra>): PriceListSummaryDto[] {
    return lists.map((list) => this.mapPriceListToSummaryDto(list, extras.get(list.id) ?? { supersededById: null }))
  }

  mapPriceListToDto(list: PriceListWithGrid, extra: PriceListExtra): PriceListDto {
    return {
      ...summaryOf(list, extra),
      rows: [...list.rows].sort(byDaySet).map((row): PriceRowDto => ({
        id: row.id,
        weekdays: row.weekdays,
        publicHoliday: row.publicHoliday,
        startMinute: row.startMinute,
        endMinute: row.endMinute,
        cells: cellsToDto(row.cells),
      })),
      surcharges: [...list.surcharges]
        .sort((a, b) => a.id - b.id)
        .map((surcharge): SurchargeDto => ({
          id: surcharge.id,
          name: surcharge.name,
          amountMinor: surcharge.amountMinor,
          unit: CHARGE_UNITS[surcharge.unit],
          weekdays: surcharge.weekdays,
          publicHoliday: surcharge.publicHoliday,
          fromMinute: surcharge.fromMinute,
          toMinute: surcharge.toMinute,
          appliesIndoor: surcharge.appliesIndoor,
          appliesFloodlit: surcharge.appliesFloodlit,
          appliesSurface: surfaceToDto(surcharge.appliesSurface),
        })),
    }
  }

  createPriceListFromDto(dto: SavePriceListDto, extra: PriceListCreateExtra): Prisma.PriceListUncheckedCreateInput {
    return {
      centreId: extra.centreId,
      activityId: extra.activityId,
      supersedesId: extra.supersedesId,
      status: PriceListStatus.draft,
      ...this.mutatePriceListFromDto(dto),
      updatedBy: extra.updatedBy,
    }
  }

  /** The header columns a save replaces (a draft only). */
  mutatePriceListFromDto(dto: SavePriceListDto) {
    return {
      name: dto.name,
      validFrom: fromLocalDate(dto.validFrom),
      validTo: dto.validTo === null ? null : fromLocalDate(dto.validTo),
      unit: PRICE_UNITS[dto.unit],
      vatRateBp: dto.vatRateBp,
      surfaceFilter: surfaceFromDto(dto.surfaceFilter),
      indoorFilter: dto.indoorFilter,
    }
  }

  /** The rows, cells and surcharges of a body, for three `createMany`s. */
  createPriceListChildrenFromDto(dto: SavePriceListDto, extra: PriceListChildrenExtra): PriceListChildren {
    const { centreId, priceListId, updatedBy, rowIds } = extra
    const rowId = (index: number): string => {
      const id = rowIds[index]
      if (id === undefined) throw new Error('Every row needs a generated id.')
      return id
    }
    return {
      rows: dto.rows.map((row, index) => ({
        id: rowId(index),
        centreId,
        priceListId,
        weekdays: row.weekdays,
        publicHoliday: row.publicHoliday,
        startMinute: row.startMinute,
        endMinute: row.endMinute,
        updatedBy,
      })),
      cells: dto.rows.flatMap((row, index) =>
        row.cells.map((cell) => ({
          centreId,
          priceRowId: rowId(index),
          groupId: cell.groupId,
          amountMinor: cell.amountMinor,
          updatedBy,
        })),
      ),
      surcharges: dto.surcharges.map((surcharge) => ({
        centreId,
        priceListId,
        name: surcharge.name,
        amountMinor: surcharge.amountMinor,
        unit: SURCHARGE_UNITS[surcharge.unit],
        weekdays: surcharge.weekdays,
        publicHoliday: surcharge.publicHoliday,
        fromMinute: surcharge.fromMinute,
        toMinute: surcharge.toMinute,
        appliesIndoor: surcharge.appliesIndoor,
        appliesFloodlit: surcharge.appliesFloodlit,
        appliesSurface: surfaceFromDto(surcharge.appliesSurface),
        updatedBy,
      })),
    }
  }

  /** A stored list's audited values; `mapSavePriceListToAudit` of the body that saved it compares equal. */
  mapPriceListToAudit(list: PriceListWithGrid): PriceListAudit {
    const dto = this.mapPriceListToDto(list, { supersededById: null })
    return {
      activityId: list.activityId,
      supersedesId: list.supersedesId,
      ...this.mapSavePriceListToAudit(dto),
    }
  }

  /** A body's audited values: the header, rows in day-set order, cells by group, surcharges as saved. */
  mapSavePriceListToAudit(dto: SavePriceListDto): PriceListAudit {
    return {
      name: dto.name,
      validFrom: dto.validFrom,
      validTo: dto.validTo,
      unit: dto.unit,
      vatRateBp: dto.vatRateBp,
      surfaceFilter: dto.surfaceFilter,
      indoorFilter: dto.indoorFilter,
      rows: [...dto.rows].sort(byDaySet).map(rowToAudit),
      surcharges: dto.surcharges.map((surcharge) => ({
        name: surcharge.name,
        amountMinor: surcharge.amountMinor,
        unit: surcharge.unit,
        weekdays: surcharge.weekdays,
        publicHoliday: surcharge.publicHoliday,
        fromMinute: surcharge.fromMinute,
        toMinute: surcharge.toMinute,
        appliesIndoor: surcharge.appliesIndoor,
        appliesFloodlit: surcharge.appliesFloodlit,
        appliesSurface: surcharge.appliesSurface,
      })),
    }
  }
}
