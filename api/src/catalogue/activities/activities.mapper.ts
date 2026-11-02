import { Injectable } from '@nestjs/common'

import { Activity, BookingPickMode, CourtSurface, PaymentMethod, Prisma } from '../../../generated/prisma'
import { isRacketSport, sportPresetFromDto, sportPresetToDto } from '../presets/sport-presets'
import { SURFACES } from '../resources/resources.mapper'
import { Season } from '../resources/season'
import { ActivityDto, CreateActivityDto, UpdateActivityDto } from './activities.dto'
import { BookingPickModeEnum, PaymentMethodEnum } from './activities.enum'

/** What the list and the detail derive from the activity's non-archived resources (design §4). */
export interface ActivityExtra {
  resourceCount: number
  /** Distinct, in enum order. */
  surfaces: CourtSurface[]
  season: Season | null
}

/** The settings an admin edits: the merged result is validated whole (design §4). */
export type ActivitySettings = Pick<
  Activity,
  | 'name'
  | 'sportPreset'
  | 'customRacket'
  | 'slotMinutes'
  | 'minMinutes'
  | 'maxMinutes'
  | 'offeredMinutes'
  | 'horizonDays'
  | 'defaultPickMode'
  | 'calendarModeEnabled'
  | 'timeSlotsModeEnabled'
  | 'bookable'
  | 'paymentMethods'
>

interface ActivityCreateExtra {
  centreId: string
  sortOrder: number
  updatedBy: string
  bookable: boolean
}

const NO_RESOURCES: ActivityExtra = { resourceCount: 0, surfaces: [], season: null }
/** A booking length offered on create when the slot divides it (always, with 15, 30 or 60). */
const DEFAULT_OFFERED = 60
const DEFAULT_MAX = 120
const DEFAULT_HORIZON_DAYS = 14

const PICK_MODES: Record<BookingPickMode, BookingPickModeEnum> = {
  [BookingPickMode.calendar]: BookingPickModeEnum.CALENDAR,
  [BookingPickMode.time_slots]: BookingPickModeEnum.TIME_SLOTS,
}

const BOOKING_PICK_MODES: Record<BookingPickModeEnum, BookingPickMode> = {
  [BookingPickModeEnum.CALENDAR]: BookingPickMode.calendar,
  [BookingPickModeEnum.TIME_SLOTS]: BookingPickMode.time_slots,
}

const PAYMENT_METHODS: Record<PaymentMethod, PaymentMethodEnum> = {
  [PaymentMethod.gateway]: PaymentMethodEnum.GATEWAY,
  [PaymentMethod.credit]: PaymentMethodEnum.CREDIT,
  [PaymentMethod.pass]: PaymentMethodEnum.PASS,
  [PaymentMethod.voucher]: PaymentMethodEnum.VOUCHER,
  [PaymentMethod.benefit_card]: PaymentMethodEnum.BENEFIT_CARD,
}

/** In enum order, so the same set is the same value whatever order a client sent. */
const methodsFromDto = (methods: PaymentMethodEnum[]): PaymentMethod[] =>
  Object.values(PaymentMethod).filter((method) => methods.includes(PAYMENT_METHODS[method]))

const ascending = (values: number[]): number[] => [...values].sort((a, b) => a - b)

@Injectable()
export class ActivitiesMapper {
  mapActivityToDto(activity: Activity, extra: ActivityExtra = NO_RESOURCES): ActivityDto {
    return {
      id: activity.id,
      name: activity.name,
      sportPreset: sportPresetToDto(activity.sportPreset),
      racket: isRacketSport(activity),
      sortOrder: activity.sortOrder,
      slotMinutes: activity.slotMinutes,
      minMinutes: activity.minMinutes,
      maxMinutes: activity.maxMinutes,
      offeredMinutes: activity.offeredMinutes,
      horizonDays: activity.horizonDays,
      defaultPickMode: PICK_MODES[activity.defaultPickMode],
      calendarModeEnabled: activity.calendarModeEnabled,
      timeSlotsModeEnabled: activity.timeSlotsModeEnabled,
      bookable: activity.bookable,
      paymentMethods: activity.paymentMethods.map((method) => PAYMENT_METHODS[method]),
      archivedAt: activity.archivedAt,
      resourceCount: extra.resourceCount,
      surfaces: extra.surfaces.map((surface) => SURFACES[surface]),
      season: extra.season,
    }
  }

  mapArrayActivityToDto(activities: Activity[], extras: Map<string, ActivityExtra>): ActivityDto[] {
    return activities.map((activity) => this.mapActivityToDto(activity, extras.get(activity.id)))
  }

  /** Design §2.1 defaults: min = slot, max = max(slot, 120), offered [60], horizon 14, both modes, calendar first. */
  createActivityFromDto(dto: CreateActivityDto, extra: ActivityCreateExtra): Prisma.ActivityUncheckedCreateInput {
    const sportPreset = sportPresetFromDto(dto.sportPreset ?? null)
    return {
      centreId: extra.centreId,
      name: dto.name,
      sportPreset,
      customRacket: sportPreset === null && dto.racket === true,
      bookable: extra.bookable,
      sortOrder: extra.sortOrder,
      slotMinutes: dto.slotMinutes,
      minMinutes: dto.slotMinutes,
      maxMinutes: Math.max(dto.slotMinutes, DEFAULT_MAX),
      offeredMinutes: [DEFAULT_OFFERED % dto.slotMinutes === 0 ? DEFAULT_OFFERED : dto.slotMinutes],
      horizonDays: DEFAULT_HORIZON_DAYS,
      defaultPickMode: BookingPickMode.calendar,
      calendarModeEnabled: true,
      timeSlotsModeEnabled: true,
      updatedBy: extra.updatedBy,
    }
  }

  /** The activity's settings with the request's keys applied; `offeredMinutes` ascending. */
  patchActivityFromDto(dto: UpdateActivityDto, activity: Activity): ActivitySettings {
    const sportPreset = dto.sportPreset === undefined ? activity.sportPreset : sportPresetFromDto(dto.sportPreset)
    return {
      name: dto.name ?? activity.name,
      sportPreset,
      // Whatever the row held: a preset carries its own mark, and the CHECK refuses both.
      customRacket: sportPreset === null && (dto.racket ?? activity.customRacket),
      slotMinutes: dto.slotMinutes ?? activity.slotMinutes,
      minMinutes: dto.minMinutes ?? activity.minMinutes,
      maxMinutes: dto.maxMinutes ?? activity.maxMinutes,
      offeredMinutes: ascending(dto.offeredMinutes ?? activity.offeredMinutes),
      horizonDays: dto.horizonDays ?? activity.horizonDays,
      defaultPickMode:
        dto.defaultPickMode === undefined ? activity.defaultPickMode : BOOKING_PICK_MODES[dto.defaultPickMode],
      calendarModeEnabled: dto.calendarModeEnabled ?? activity.calendarModeEnabled,
      timeSlotsModeEnabled: dto.timeSlotsModeEnabled ?? activity.timeSlotsModeEnabled,
      bookable: dto.bookable ?? activity.bookable,
      paymentMethods: dto.paymentMethods === undefined ? activity.paymentMethods : methodsFromDto(dto.paymentMethods),
    }
  }
}
