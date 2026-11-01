import { mockupTokens } from 'src/app/tokens'

import type { BookingResourceRefDto } from 'src/api/model'

export const COURT_LIT_FILL = '--court-lit-fill'
export const COURT_TILE_ATTRIBUTE = 'data-court-tile'
export const DAY_HEAD_TOP = '--day-head-top'

const tileSelector = (id: string) => `[${COURT_TILE_ATTRIBUTE}="${id}"]`

const litFill = (fill: string) => `{${COURT_LIT_FILL}:${fill}}`

// The map's tile takes a tint; the rows without the court go quieter, and those with it stay exactly as they are.
export const courtRule = (id: string, fill: string) =>
  `${tileSelector(id)}${litFill(fill)}` +
  `[data-resource-ids]:not([data-resource-ids~="${id}"]){opacity:${String(mockupTokens.courtMap.quietOpacity)}}`

export const tilesRule = (ids: readonly string[], fill: string) =>
  ids.length === 0 ? '' : `${ids.map(tileSelector).join(',')}${litFill(fill)}`

// What the pointer or focus is on: a court's tile, or the courts of the chip or Časy row under it.
export const courtsUnder = (target: EventTarget | null): { tile: string | null; courts: string[] } => {
  if (!(target instanceof Element)) return { tile: null, courts: [] }
  const tile = target.closest(`[${COURT_TILE_ATTRIBUTE}]`)?.getAttribute(COURT_TILE_ATTRIBUTE) ?? null
  if (tile !== null) return { tile, courts: [] }
  const chip = target.closest('[data-resource-id]')?.getAttribute('data-resource-id')
  if (chip) return { tile: null, courts: [chip] }
  const row = target.closest('[data-resource-ids]')?.getAttribute('data-resource-ids')
  return { tile: null, courts: row ? row.split(' ') : [] }
}

type CourtGroup = { key: 'indoor' | 'outdoor'; courts: BookingResourceRefDto[] }

export const courtGroups = (courts: readonly BookingResourceRefDto[]): CourtGroup[] =>
  (
    [
      { key: 'indoor', courts: courts.filter(({ indoor }) => indoor) },
      { key: 'outdoor', courts: courts.filter(({ indoor }) => !indoor) },
    ] satisfies CourtGroup[]
  ).filter((group) => group.courts.length > 0)
