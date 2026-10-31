import { mockupTokens } from 'src/app/tokens'

import type { BookingResourceRefDto } from 'src/api/model'

export const COURT_LIT = '--court-lit'
export const COURT_LIT_FILL = '--court-lit-fill'
export const COURT_TILE_ATTRIBUTE = 'data-court-tile'

type Colors = { ring: string; fill: string; paper: string }

const tileSelector = (id: string) => `[${COURT_TILE_ATTRIBUTE}="${id}"]`

const litProperties = ({ ring, fill }: Colors) => `{${COURT_LIT}:${ring};${COURT_LIT_FILL}:${fill}}`

// The map's tile, every chip and calendar row of the court; a Časy row with the court free, the others quieter.
export const courtRule = (id: string, colors: Colors) =>
  `[data-resource-id="${id}"],${tileSelector(id)}${litProperties(colors)}` +
  `[data-resource-ids~="${id}"]{background-color:${colors.fill};border-radius:${String(mockupTokens.courtMap.rowRadius)}px}` +
  `[data-resource-ids~="${id}"] button:not([aria-pressed="true"]){background-color:${colors.paper}}` +
  `[data-resource-ids]:not([data-resource-ids~="${id}"]){opacity:${String(mockupTokens.courtMap.quietOpacity)}}`

export const tilesRule = (ids: readonly string[], colors: Colors) =>
  ids.length === 0 ? '' : `${ids.map(tileSelector).join(',')}${litProperties(colors)}`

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

// A court's times may all lie off screen (a late free time, a calendar column scrolled away): bring the first into view.
export const revealCourt = (id: string) => {
  const lit = [...document.querySelectorAll(`[data-resource-id="${id}"],[data-resource-ids~="${id}"]`)]
  const inView = lit.some((element) => {
    const { top, bottom, left, right } = element.getBoundingClientRect()
    return bottom > 0 && top < window.innerHeight && right > 0 && left < window.innerWidth
  })
  if (!inView) lit[0]?.scrollIntoView({ block: 'center', inline: 'center' })
}

type CourtGroup = { key: 'indoor' | 'outdoor'; courts: BookingResourceRefDto[] }

export const courtGroups = (courts: readonly BookingResourceRefDto[]): CourtGroup[] =>
  (
    [
      { key: 'indoor', courts: courts.filter(({ indoor }) => indoor) },
      { key: 'outdoor', courts: courts.filter(({ indoor }) => !indoor) },
    ] satisfies CourtGroup[]
  ).filter((group) => group.courts.length > 0)
