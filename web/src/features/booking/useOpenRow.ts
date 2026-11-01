import { useState } from 'react'

type OpenRow = { scope: string; day: string; start: number }

const NOTHING_FOLDED: ReadonlySet<string> = new Set()

// The one time row open in the picker. It belongs to what the rows were listed for: another activity, length or surface
// lists other rows, so nothing is open there. A row holding a chosen court stays open besides, until its count button folds
// it: remembered per day and time, as a day's rows change places when the first date changes.
export const useOpenRow = (scope: string) => {
  const [open, setOpen] = useState<OpenRow | null>(null)
  const [folded, setFolded] = useState(NOTHING_FOLDED)
  const keyOf = (day: string, start: number) => `${scope} ${day} ${String(start)}`
  return {
    openStartOf: (day: string) => (open?.scope === scope && open.day === day ? open.start : null),
    isFolded: (day: string, start: number) => folded.has(keyOf(day, start)),
    openRow: (day: string, start: number | null) => {
      setOpen(start === null ? null : { scope, day, start })
      if (start === null) return
      const key = keyOf(day, start)
      setFolded((rows) => (rows.has(key) ? new Set([...rows].filter((row) => row !== key)) : rows))
    },
    foldRow: (day: string, start: number) => {
      setOpen((row) => (row?.scope === scope && row.day === day && row.start === start ? null : row))
      setFolded((rows) => new Set(rows).add(keyOf(day, start)))
    },
  }
}
