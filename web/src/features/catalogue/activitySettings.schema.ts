import { z } from 'zod'

import {
  activitiesCreateBodyNameMax,
  ActivitiesUpdateBody,
  activitiesUpdateBodyOfferedMinutesMax,
} from 'src/api/zod/catalogue/catalogue.zod'
import { plainText } from 'src/utils/plainText'

import { SLOT_MINUTES, type SlotMinutes } from './catalogue.format'

import type { ActivityDto, UpdateActivityDto, UpdateActivityDtoSlotMinutes } from 'src/api/model'

const SLOT_VALUE = { '15': 15, '30': 30, '60': 60 } as const satisfies Record<SlotMinutes, UpdateActivityDtoSlotMinutes>

// A sport's, court's or add-on's name measured as the api stores it (NFC, trimmed): plain text of the generated
// length, not blank.
export const catalogueName = (max: number) =>
  z
    .string()
    .transform((name) => name.normalize('NFC').trim())
    .pipe(plainText(max).refine((name) => name !== '', 'validation.required'))

export const newActivitySchema = z.object({
  name: catalogueName(activitiesCreateBodyNameMax),
  slotMinutes: z.enum(SLOT_MINUTES),
})
export type NewActivityValues = z.infer<typeof newActivitySchema>

export const slotValue = (slot: SlotMinutes) => SLOT_VALUE[slot]
const slotKey = (minutes: number) => SLOT_MINUTES.find((slot) => SLOT_VALUE[slot] === minutes) ?? SLOT_MINUTES[0]

// The selected sport's settings (granularity and pick modes, §2.1); the selects hold their numbers as text. Only the
// rules the screen draws are checked here; the api checks the rest (INVALID_BOOKING_LENGTHS, PICK_MODE_DISABLED).
export const activitySettingsSchema = ActivitiesUpdateBody.pick({
  defaultPickMode: true,
  calendarModeEnabled: true,
  timeSlotsModeEnabled: true,
})
  .required()
  .extend({
    slotMinutes: z.enum(SLOT_MINUTES),
    minMinutes: z.string(),
    maxMinutes: z.string(),
    horizonDays: z.string(),
    offeredMinutes: z.array(z.number()).max(activitiesUpdateBodyOfferedMinutesMax),
  })
  .superRefine((values, context) => {
    if (Number(values.minMinutes) > Number(values.maxMinutes)) {
      context.addIssue({ code: 'custom', path: ['minMinutes'], message: 'catalogue.granularity.minAboveMax' })
    }
    if (values.offeredMinutes.length === 0) {
      context.addIssue({ code: 'custom', path: ['offeredMinutes'], message: 'catalogue.granularity.offeredRequired' })
    }
    const defaultEnabled =
      values.defaultPickMode === 'calendar' ? values.calendarModeEnabled : values.timeSlotsModeEnabled
    if (!defaultEnabled) {
      context.addIssue({ code: 'custom', path: ['defaultPickMode'], message: 'catalogue.pickMode.defaultDisabled' })
    }
  })
export type ActivitySettingsValues = z.infer<typeof activitySettingsSchema>

export const toSettingsValues = (activity: ActivityDto): ActivitySettingsValues => ({
  slotMinutes: slotKey(activity.slotMinutes),
  minMinutes: String(activity.minMinutes),
  maxMinutes: String(activity.maxMinutes),
  horizonDays: String(activity.horizonDays),
  offeredMinutes: activity.offeredMinutes,
  defaultPickMode: activity.defaultPickMode,
  calendarModeEnabled: activity.calendarModeEnabled,
  timeSlotsModeEnabled: activity.timeSlotsModeEnabled,
})

export const settingsBody = (values: ActivitySettingsValues): UpdateActivityDto => ({
  slotMinutes: slotValue(values.slotMinutes),
  minMinutes: Number(values.minMinutes),
  maxMinutes: Number(values.maxMinutes),
  horizonDays: Number(values.horizonDays),
  offeredMinutes: [...values.offeredMinutes].sort((a, b) => a - b),
  defaultPickMode: values.defaultPickMode,
  calendarModeEnabled: values.calendarModeEnabled,
  timeSlotsModeEnabled: values.timeSlotsModeEnabled,
})
