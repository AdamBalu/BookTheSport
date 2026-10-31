import { BookingPickMode, CourtSurface } from 'src/api/model'

import type { Block } from './timeline.model'

// The picker's state lives in the URL, so a reload, a shared link and the sign-in round trip (G1) all come back to the
// same selection: per-court `blocks`. Links from before the per-court time slots keep working: `start`, `minutes` and
// `resources` read as one block per court; `courts` is ignored and dropped with the next change. `blocksDate` is the
// selection's day when it is not `date`: time slots show several days, and a tap must not move the columns. `pick` holds
// the courts picked on the map (T21-T27), which narrow the view and select nothing.
export type BookingParams = {
  date: string | null
  mode: BookingPickMode | null
  minutes: number | null
  surface: CourtSurface | null
  blocks: Block[]
  blocksDate: string | null
  picks: string[]
  restored: boolean
}

export type ParamChange = Partial<
  Record<'date' | 'blocksDate' | 'mode' | 'minutes' | 'surface' | 'restored', string | null>
> & {
  blocks?: readonly Block[]
  picks?: readonly string[]
}

const DATE = /^\d{4}-\d{2}-\d{2}$/u

const positiveInt = (text: string | null) => {
  if (text === null || !/^\d{1,4}$/u.test(text)) return null
  const value = Number(text)
  return value > 0 ? value : null
}

// `blocks=<resourceId>~<start>~<minutes>,…`: the calendar's blocks, one per court.
const BLOCK = /^([0-9a-f-]{36})~(\d{1,4})~(\d{1,4})$/u

const readBlocks = (text: string | null) => {
  const blocks = (text ?? '').split(',').flatMap((part) => {
    const match = BLOCK.exec(part)
    return match ? [{ resourceId: match[1] ?? '', start: Number(match[2]), minutes: Number(match[3]) }] : []
  })
  return blocks.filter(
    (block, index) => block.minutes > 0 && blocks.findIndex((other) => other.resourceId === block.resourceId) === index,
  )
}

const readLegacySelection = (search: URLSearchParams, minutes: number | null) => {
  const start = search.get('start')
  if (start === null || !/^\d{1,4}$/u.test(start) || minutes === null) return []
  const ids = [...new Set((search.get('resources') ?? '').split(',').filter(Boolean))]
  return ids.map((resourceId) => ({ resourceId, start: Number(start), minutes }))
}

const UUID = /^[0-9a-f-]{36}$/u

const readPicks = (text: string | null) => [...new Set((text ?? '').split(',').filter((id) => UUID.test(id)))]

const oneOf = <T extends string>(values: Record<string, T>, text: string | null) =>
  Object.values(values).find((value) => value === text) ?? null

export const readParams = (search: URLSearchParams): BookingParams => {
  const minutes = positiveInt(search.get('minutes'))
  const blocks = readBlocks(search.get('blocks'))
  const date = search.get('date')
  const blocksDate = search.get('blocksDate')
  return {
    date: date !== null && DATE.test(date) ? date : null,
    blocksDate: blocksDate !== null && DATE.test(blocksDate) ? blocksDate : null,
    mode: oneOf(BookingPickMode, search.get('mode')),
    minutes,
    surface: oneOf(CourtSurface, search.get('surface')),
    blocks: blocks.length > 0 ? blocks : readLegacySelection(search, minutes),
    picks: readPicks(search.get('pick')),
    restored: search.get('restored') === '1',
  }
}

const put = (search: URLSearchParams, key: string, value: string | null | undefined) => {
  if (value === undefined) return
  if (value === null) search.delete(key)
  else search.set(key, value)
}

export const applyChange = (current: URLSearchParams, { blocks, picks, ...rest }: ParamChange) => {
  const next = new URLSearchParams(current)
  for (const [key, value] of Object.entries(rest)) put(next, key, value)
  next.delete('courts')
  if (picks) put(next, 'pick', picks.length === 0 ? null : picks.join(','))
  if (blocks) {
    next.delete('start')
    next.delete('resources')
    if (rest.blocksDate === undefined) next.delete('blocksDate')
  }
  if (blocks?.length === 0) next.delete('blocks')
  else if (blocks)
    next.set(
      'blocks',
      blocks.map((block) => `${block.resourceId}~${String(block.start)}~${String(block.minutes)}`).join(','),
    )
  return next
}
