import { type KeyboardEvent, useMemo, useState } from 'react'

import type { DayResourceDto } from 'src/api/model'

export type Spot = { resourceId: string; minute: number }

const STEP: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }
const VERTICAL: Record<string, string> = {
  ArrowUp: 'ArrowLeft',
  ArrowDown: 'ArrowRight',
  ArrowLeft: 'ArrowUp',
  ArrowRight: 'ArrowDown',
}

export const cellKey = ({ resourceId, minute }: Spot) => `${resourceId}@${String(minute)}`

// The timeline is one tab stop (a roving tabindex): the chosen start, else the first free slot; the arrows move along
// a court's free slots and to the nearest free slot of the neighbouring court, Home and End to a court's ends. With time
// running down (`vertical`), up and down move in time and left and right across courts.
export const useTimelineFocus = (resources: readonly DayResourceDto[], chosen: Spot | null, vertical: boolean) => {
  const rows = useMemo(
    () =>
      resources
        .map((resource) => ({ resourceId: resource.id, minutes: resource.freeSlots.map((slot) => slot.startMinute) }))
        .filter((row) => row.minutes.length > 0),
    [resources],
  )
  const [active, setActive] = useState<Spot | null>(null)
  const exists = (spot: Spot | null) =>
    spot !== null && rows.some((row) => row.resourceId === spot.resourceId && row.minutes.includes(spot.minute))
  const first = rows[0] && { resourceId: rows[0].resourceId, minute: rows[0].minutes[0] ?? 0 }
  const current = exists(active) ? active : exists(chosen) ? chosen : (first ?? null)

  const target = (pressed: string): Spot | null => {
    const key = vertical ? (VERTICAL[pressed] ?? pressed) : pressed
    if (!current) return null
    const index = rows.findIndex((row) => row.resourceId === current.resourceId)
    const row = rows[index]
    if (!row) return null
    const at = row.minutes.indexOf(current.minute)
    if (key === 'Home' || key === 'End') {
      const minute = key === 'Home' ? row.minutes[0] : row.minutes[row.minutes.length - 1]
      return minute === undefined ? null : { resourceId: row.resourceId, minute }
    }
    const step = STEP[key]
    if (step === undefined) return null
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const minute = row.minutes[at + step]
      return minute === undefined ? null : { resourceId: row.resourceId, minute }
    }
    const other = rows[index + step]
    if (!other) return null
    const nearest = other.minutes.reduce((best, minute) =>
      Math.abs(minute - current.minute) < Math.abs(best - current.minute) ? minute : best,
    )
    return { resourceId: other.resourceId, minute: nearest }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const next = target(event.key)
    if (!next) return
    event.preventDefault()
    setActive(next)
    event.currentTarget.querySelector<HTMLElement>(`[data-cell="${cellKey(next)}"]`)?.focus()
  }

  return {
    isTabStop: (spot: Spot) => current !== null && cellKey(current) === cellKey(spot),
    onKeyDown,
    onFocusCell: setActive,
  }
}
