import { type FocusEvent, type KeyboardEvent, type RefObject, useState } from 'react'

import type { GridColumn } from './gridLayout'

// A keyboard stop of the grid: a booking block or a free slot's "+", in its column from its first row.
type Target = { key: string; row: number; rows: number }

export const bookingNavKey = (bookingId: string) => `b:${bookingId}`
export const slotNavKey = (columnKey: string, startsAt: string) => `s:${columnKey}:${startsAt}`

const targetsOf = (column: GridColumn): Target[] =>
  [
    ...column.items.flatMap((item) =>
      item.kind === 'booking' ? [{ key: bookingNavKey(item.booking.id), row: item.row, rows: item.rows }] : [],
    ),
    ...column.slots.map((slot) => ({
      key: slotNavKey(column.source.key, slot.startsAt),
      row: slot.row,
      rows: slot.rows,
    })),
  ].sort((a, b) => a.row - b.row)

const covering = (targets: readonly Target[], row: number) =>
  targets.find((target) => target.row <= row && row < target.row + target.rows) ??
  [...targets].sort((a, b) => Math.abs(a.row - row) - Math.abs(b.row - row))[0]

// Roving tabindex over the grid (NFR-5): one tab stop, the arrows move between blocks and free cells, Enter opens
// (the native button), Esc leaves. The stop is keyed by court (or day) and instant, or by booking, so a live refetch
// keeps it and its focus (Review Focus 2).
export const useGridKeyboard = (
  columns: readonly GridColumn[],
  root: RefObject<HTMLElement | null>,
  onEscape: () => void,
) => {
  const [current, setCurrent] = useState<string | null>(null)
  const perColumn = columns.map(targetsOf)
  const all = perColumn.flat()
  const active = all.some((target) => target.key === current) ? current : (all[0]?.key ?? null)

  const move = (key: string | undefined) => {
    if (!key) return
    setCurrent(key)
    root.current?.querySelector<HTMLElement>(`[data-nav="${CSS.escape(key)}"]`)?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const key = event.currentTarget.dataset.nav
    const column = perColumn.findIndex((targets) => targets.some((target) => target.key === key))
    const targets = perColumn[column] ?? []
    const target = targets.find((entry) => entry.key === key)
    if (event.key === 'Escape') {
      onEscape()
      return
    }
    if (!target) return
    const across = (step: number) => {
      for (let index = column + step; index >= 0 && index < perColumn.length; index += step) {
        const found = covering(perColumn[index] ?? [], target.row)
        if (found) return found.key
      }
      return undefined
    }
    const next: Partial<Record<string, () => string | undefined>> = {
      ArrowDown: () => targets.find((entry) => entry.row > target.row)?.key,
      ArrowUp: () => targets.filter((entry) => entry.row < target.row).at(-1)?.key,
      ArrowRight: () => across(1),
      ArrowLeft: () => across(-1),
    }
    const pick = next[event.key]
    if (!pick) return
    event.preventDefault()
    move(pick())
  }

  return {
    tabIndexOf: (key: string) => (key === active ? 0 : -1),
    onKeyDown,
    // Focus by Tab or a click moves the stop there too.
    onFocus: (event: FocusEvent<HTMLElement>) => {
      const key = event.target.dataset.nav
      if (key) setCurrent(key)
    },
  }
}
