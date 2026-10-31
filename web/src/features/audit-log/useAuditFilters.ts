import { useState } from 'react'

import { addDays, centreToday, daysBetween } from 'src/utils/localTime'

import type { AuditCategory, AuditLogFilterDto } from 'src/api/model'

// The api's window (design §2.2): 30 days unless asked, at most 92, both counted in whole days of the centre's calendar.
const DEFAULT_WINDOW_DAYS = 30
const MAX_WINDOW_DAYS = 92

export type DayRange = { from: string; to: string }
export type RangeProblem = 'windowTooLong' | 'toBeforeFrom'
export type AuditCustomer = { id: string; name: string }

const rangeProblem = ({ from, to }: DayRange): RangeProblem | null => {
  if (from > to) return 'toBeforeFrom'
  return daysBetween(from, to) >= MAX_WINDOW_DAYS ? 'windowTooLong' : null
}

const defaultRange = (timezone: string): DayRange => {
  const to = centreToday(timezone)
  return { from: addDays(to, 1 - DEFAULT_WINDOW_DAYS), to }
}

// What the filter row holds. A range the api would refuse stays in the fields, marked, while the list and the file keep
// the last one that stood (G-A1 "the last result stays").
export const useAuditFilters = (timezone: string) => {
  const [initial] = useState(() => defaultRange(timezone))
  const [range, setRange] = useState(initial)
  const [applied, setApplied] = useState(initial)
  const [category, setCategory] = useState<AuditCategory | null>(null)
  const [actorAccountId, setActorAccountId] = useState<string | null>(null)
  const [customer, setCustomer] = useState<AuditCustomer | null>(null)

  const changeRange = (next: DayRange) => {
    setRange(next)
    if (rangeProblem(next) === null) setApplied(next)
  }
  const clear = () => {
    setRange(initial)
    setApplied(initial)
    setCategory(null)
    setActorAccountId(null)
    setCustomer(null)
  }

  const rangeChanged = range.from !== initial.from || range.to !== initial.to
  const filter: AuditLogFilterDto & DayRange = {
    ...applied,
    ...(category !== null && { category }),
    ...(actorAccountId !== null && { actorAccountId }),
    ...(customer !== null && { customerId: customer.id }),
  }

  return {
    range,
    problem: rangeProblem(range),
    category,
    actorAccountId,
    customer,
    filter,
    activeCount: [rangeChanged, category !== null, actorAccountId !== null, customer !== null].filter(Boolean).length,
    changeRange,
    setCategory,
    setActorAccountId,
    setCustomer,
    clear,
  }
}

export type AuditFilters = ReturnType<typeof useAuditFilters>
