import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { z } from 'zod'

import { AuditCategory, type AuditLogFilterDto } from 'src/api/model'
import { addDays, centreToday, daysBetween } from 'src/utils/localTime'

// The api's window (design §2.2): 30 days unless asked, at most 92, both counted in whole days of the centre's calendar.
const DEFAULT_WINDOW_DAYS = 30
const MAX_WINDOW_DAYS = 92

const dayRangeSchema = z.object({ from: z.string(), to: z.string() })
const customerSchema = z.object({ id: z.string(), name: z.string() })

// The list's place, kept in this history entry so Back returns to it. Never the URL: a customer's id stays out of what
// can be shared (XC-16). An entry may hold an older shape, so it is read, not trusted.
const auditPlaceSchema = z.object({
  visit: z.string(),
  range: dayRangeSchema,
  applied: dayRangeSchema,
  category: z.enum(AuditCategory).nullable(),
  actorAccountId: z.string().nullable(),
  customer: customerSchema.nullable(),
  pages: z.number().int().positive(),
})

type AuditPlace = z.infer<typeof auditPlaceSchema>
export type DayRange = z.infer<typeof dayRangeSchema>
export type RangeProblem = 'windowTooLong' | 'toBeforeFrom'
export type AuditCustomer = z.infer<typeof customerSchema>

const rangeProblem = ({ from, to }: DayRange): RangeProblem | null => {
  if (from > to) return 'toBeforeFrom'
  return daysBetween(from, to) >= MAX_WINDOW_DAYS ? 'windowTooLong' : null
}

const defaultRange = (timezone: string): DayRange => {
  const to = centreToday(timezone)
  return { from: addDays(to, 1 - DEFAULT_WINDOW_DAYS), to }
}

// What the filter row holds. A range the api would refuse stays in the fields, marked, while the list and the file keep
// the last one that stood (G-A1 "the last result stays"). An entry with no place in it is a fresh visit: the defaults.
export const useAuditFilters = (timezone: string) => {
  const location = useLocation()
  const navigate = useNavigate()
  const [initial] = useState(() => defaultRange(timezone))
  const defaults = { range: initial, applied: initial, category: null, actorAccountId: null, customer: null, pages: 1 }
  const held = auditPlaceSchema.safeParse(location.state)
  const place: AuditPlace = held.success ? held.data : { visit: location.key, ...defaults }
  const { range, applied, category, actorAccountId, customer } = place

  const save = (change: Partial<AuditPlace>) => {
    void navigate(location.pathname, { replace: true, state: { ...place, ...change } })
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
    visit: place.visit,
    pages: place.pages,
    activeCount: [rangeChanged, category !== null, actorAccountId !== null, customer !== null].filter(Boolean).length,
    changeRange: (next: DayRange) => {
      save({ range: next, ...(rangeProblem(next) === null && { applied: next, pages: 1 }) })
    },
    setCategory: (next: AuditCategory | null) => {
      save({ category: next, pages: 1 })
    },
    setActorAccountId: (next: string | null) => {
      save({ actorAccountId: next, pages: 1 })
    },
    setCustomer: (next: AuditCustomer | null) => {
      save({ customer: next, pages: 1 })
    },
    setPages: (next: number) => {
      save({ pages: next })
    },
    clear: () => {
      save(defaults)
    },
  }
}

export type AuditFilters = ReturnType<typeof useAuditFilters>
