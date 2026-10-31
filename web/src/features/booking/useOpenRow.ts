import { useState } from 'react'

type OpenRow = { scope: string; day: string; start: number }

// The one time row open in the picker. It belongs to what the rows were listed for: another activity, length or surface
// lists other rows, so nothing is open there.
export const useOpenRow = (scope: string) => {
  const [open, setOpen] = useState<OpenRow | null>(null)
  return {
    openStartOf: (day: string) => (open?.scope === scope && open.day === day ? open.start : null),
    openRow: (day: string, start: number | null) => {
      setOpen(start === null ? null : { scope, day, start })
    },
  }
}
