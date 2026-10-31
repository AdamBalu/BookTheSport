import { Injectable } from '@nestjs/common'

import { AddOn, ChargeUnit, Prisma } from '../../../generated/prisma'
import { AddOnDto, CreateAddOnDto, UpdateAddOnDto } from './add-ons.dto'
import { ChargeUnitEnum } from './add-ons.enum'

/** The settings an admin edits. */
export type AddOnSettings = Pick<AddOn, 'name' | 'priceMinor' | 'unit' | 'onlineEnabled' | 'vatRateBp'>

interface AddOnCreateExtra {
  centreId: string
  activityId: string
  sortOrder: number
  updatedBy: string
}

const UNITS: Record<ChargeUnit, ChargeUnitEnum> = {
  [ChargeUnit.per_booking]: ChargeUnitEnum.PER_BOOKING,
  [ChargeUnit.per_hour]: ChargeUnitEnum.PER_HOUR,
}

const CHARGE_UNITS: Record<ChargeUnitEnum, ChargeUnit> = {
  [ChargeUnitEnum.PER_BOOKING]: ChargeUnit.per_booking,
  [ChargeUnitEnum.PER_HOUR]: ChargeUnit.per_hour,
}

@Injectable()
export class AddOnsMapper {
  mapAddOnToDto(addOn: AddOn): AddOnDto {
    return {
      id: addOn.id,
      activityId: addOn.activityId,
      name: addOn.name,
      priceMinor: addOn.priceMinor,
      unit: UNITS[addOn.unit],
      onlineEnabled: addOn.onlineEnabled,
      vatRateBp: addOn.vatRateBp,
      archivedAt: addOn.archivedAt,
    }
  }

  mapArrayAddOnToDto(addOns: AddOn[]): AddOnDto[] {
    return addOns.map((addOn) => this.mapAddOnToDto(addOn))
  }

  createAddOnFromDto(dto: CreateAddOnDto, extra: AddOnCreateExtra): Prisma.AddOnUncheckedCreateInput {
    return {
      centreId: extra.centreId,
      activityId: extra.activityId,
      name: dto.name,
      priceMinor: dto.priceMinor,
      unit: CHARGE_UNITS[dto.unit],
      onlineEnabled: dto.onlineEnabled,
      vatRateBp: dto.vatRateBp ?? null,
      sortOrder: extra.sortOrder,
      updatedBy: extra.updatedBy,
    }
  }

  /** The add-on's settings with the request's keys applied. */
  patchAddOnFromDto(dto: UpdateAddOnDto, addOn: AddOn): AddOnSettings {
    return {
      name: dto.name ?? addOn.name,
      priceMinor: dto.priceMinor ?? addOn.priceMinor,
      unit: dto.unit === undefined ? addOn.unit : CHARGE_UNITS[dto.unit],
      onlineEnabled: dto.onlineEnabled ?? addOn.onlineEnabled,
      vatRateBp: dto.vatRateBp === undefined ? addOn.vatRateBp : dto.vatRateBp,
    }
  }
}
