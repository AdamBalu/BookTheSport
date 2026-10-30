import { z } from 'zod'

import {
  CustomerGroupsCreateBody,
  customerGroupsCreateBodyNameMax,
  customerGroupsCreateBodyValidityMonthsMax,
} from 'src/api/zod/customer-groups/customer-groups.zod'
import { formatMmdd, parseMmdd } from 'src/utils/localTime'
import { plainName } from 'src/utils/plainText'

import { sameValidity } from './customerGroups.format'

import type { CreateCustomerGroupDto, CustomerGroupDto, GroupValidityDto, UpdateCustomerGroupDto } from 'src/api/model'

const WHOLE_NUMBER = /^\d+$/

const monthsValue = (text: string) => {
  const months = WHOLE_NUMBER.test(text.trim()) ? Number(text.trim()) : 0
  return months >= 1 && months <= customerGroupsCreateBodyValidityMonthsMax ? months : null
}

// The validity's secondary input is kept as typed (G9: a date, "30. 6.", a month count); only the kind's own one counts.
type ValidityValues = { kind: GroupValidityDto['kind']; untilDate: string; dayMonth: string; months: string }

// The rule the form describes, or null while its input is incomplete.
export const draftValidity = ({ kind, untilDate, dayMonth, months }: ValidityValues): GroupValidityDto | null => {
  const rule: GroupValidityDto = { kind, untilDate: null, untilMmdd: null, months: null }
  if (kind === 'until_date') return untilDate === '' ? null : { ...rule, untilDate }
  if (kind === 'yearly') {
    const untilMmdd = parseMmdd(dayMonth)
    return untilMmdd === null ? null : { ...rule, untilMmdd }
  }
  if (kind === 'months') {
    const count = monthsValue(months)
    return count === null ? null : { ...rule, months: count }
  }
  return rule
}

// The group dialog (G9): the join rule only when creating; "Jen pro nové členy" or the recompute on an edit.
export const groupSchema = CustomerGroupsCreateBody.pick({ joinRule: true })
  .extend({
    name: plainName(customerGroupsCreateBodyNameMax),
    kind: CustomerGroupsCreateBody.shape.validity.shape.kind,
    untilDate: z.string(),
    dayMonth: z.string(),
    months: z.string(),
    scope: z.enum(['new', 'existing']),
  })
  .superRefine((values, context) => {
    if (draftValidity(values) !== null) return
    if (values.kind === 'until_date') {
      context.addIssue({ code: 'custom', path: ['untilDate'], message: 'validation.required' })
    } else if (values.kind === 'yearly') {
      context.addIssue({ code: 'custom', path: ['dayMonth'], message: 'customerGroups.dialog.dayMonthInvalid' })
    } else {
      context.addIssue({ code: 'custom', path: ['months'], message: 'customerGroups.dialog.monthsInvalid' })
    }
  })
export type GroupValues = z.input<typeof groupSchema>

// A new group's end date starts at today; an edited group's stays empty until one is picked.
export const toGroupValues = (group: CustomerGroupDto | null, today: string): GroupValues => ({
  name: group?.name ?? '',
  joinRule: group?.joinRule === 'desk_verified' ? 'desk_verified' : 'manual',
  kind: group?.validity.kind ?? 'permanent',
  untilDate: group ? (group.validity.untilDate ?? '') : today,
  dayMonth: group?.validity.untilMmdd ? formatMmdd(group.validity.untilMmdd) : '',
  months: group?.validity.months ? String(group.validity.months) : '',
  scope: 'new',
})

export const createGroupBody = (values: GroupValues): CreateCustomerGroupDto => ({
  name: values.name.normalize('NFC').trim(),
  joinRule: values.joinRule,
  validity: draftValidity(values) ?? { kind: 'permanent', untilDate: null, untilMmdd: null, months: null },
})

// An edit sends what changed: the name, and the rule with the recompute when the admin chose it and it is possible.
export const updateGroupBody = (
  values: GroupValues,
  group: CustomerGroupDto,
  recomputable: boolean,
): UpdateCustomerGroupDto => {
  const name = values.name.normalize('NFC').trim()
  const validity = draftValidity(values)
  const changed = validity !== null && !sameValidity(validity, group.validity)
  return {
    ...(name !== group.name && { name }),
    ...(changed && { validity }),
    ...(changed && recomputable && values.scope === 'existing' && { applyToExisting: true }),
  }
}
