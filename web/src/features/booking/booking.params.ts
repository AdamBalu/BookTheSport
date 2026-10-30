import { BookingPickMode, CourtSurface } from 'src/api/model'

// The picker's state lives in the URL, so a reload, a shared link and the sign-in round trip (G1, §18.7 restore params
// `start`, `minutes`, `resources`, `courts`) all come back to the same day, mode and selection.
export type Selection = { start: number; minutes: number; resourceIds: string[] }

export type BookingParams = {
  date: string | null
  mode: BookingPickMode | null
  minutes: number | null
  courts: number | null
  surface: CourtSurface | null
  selection: Selection | null
  restored: boolean
}

export type ParamChange = Partial<
  Record<'date' | 'mode' | 'minutes' | 'courts' | 'surface' | 'restored', string | null>
> & {
  selection?: Selection | null
}

const DATE = /^\d{4}-\d{2}-\d{2}$/u

const positiveInt = (text: string | null) => {
  if (text === null || !/^\d{1,4}$/u.test(text)) return null
  const value = Number(text)
  return value > 0 ? value : null
}

const oneOf = <T extends string>(values: Record<string, T>, text: string | null) =>
  Object.values(values).find((value) => value === text) ?? null

export const readParams = (search: URLSearchParams): BookingParams => {
  const start = search.get('start')
  const startMinute = start !== null && /^\d{1,4}$/u.test(start) ? Number(start) : null
  const minutes = positiveInt(search.get('minutes'))
  const resourceIds = (search.get('resources') ?? '').split(',').filter(Boolean)
  const date = search.get('date')
  return {
    date: date !== null && DATE.test(date) ? date : null,
    mode: oneOf(BookingPickMode, search.get('mode')),
    minutes,
    courts: positiveInt(search.get('courts')),
    surface: oneOf(CourtSurface, search.get('surface')),
    selection:
      startMinute !== null && minutes !== null && resourceIds.length > 0
        ? { start: startMinute, minutes, resourceIds: [...new Set(resourceIds)] }
        : null,
    restored: search.get('restored') === '1',
  }
}

const put = (search: URLSearchParams, key: string, value: string | null | undefined) => {
  if (value === undefined) return
  if (value === null) search.delete(key)
  else search.set(key, value)
}

export const applyChange = (current: URLSearchParams, { selection, ...rest }: ParamChange) => {
  const next = new URLSearchParams(current)
  for (const [key, value] of Object.entries(rest)) put(next, key, value)
  if (selection === null) {
    next.delete('start')
    next.delete('resources')
  } else if (selection) {
    next.set('start', String(selection.start))
    next.set('minutes', String(selection.minutes))
    next.set('resources', selection.resourceIds.join(','))
  }
  return next
}
