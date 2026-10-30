export const WEEK = [1, 2, 3, 4, 5, 6, 7] as const

// The picker's state: the chosen ISO weekdays (sorted) and, between the two clicks of a range, its first day.
export type DayPick = { days: number[]; anchor: number | null }

const between = (a: number, b: number) => WEEK.filter((day) => day >= Math.min(a, b) && day <= Math.max(a, b))

// One click (G4-days): the first click of a range marks its start, the second fills it in week order (never over the
// weekend), the same day twice is that day alone; `single` (Ctrl/⌘, a long press) toggles one day and ends a range.
export const pickDay = ({ days, anchor }: DayPick, day: number, single: boolean): DayPick => {
  if (single) {
    const next = days.includes(day) ? days.filter((entry) => entry !== day) : [...days, day]
    return { days: next.sort((a, b) => a - b), anchor: null }
  }
  if (anchor === null) return { days: [day], anchor: day }
  return { days: between(anchor, day), anchor: null }
}

// While a range is open, the days the pointer or the focus would fill.
export const previewDays = (anchor: number | null, hovered: number | null) =>
  anchor === null || hovered === null ? [] : between(anchor, hovered)

// Runs of consecutive days as [first, last] pairs: [1, 2, 3, 5] → [[1, 3], [5, 5]].
export const dayRuns = (days: readonly number[]) =>
  [...days]
    .sort((a, b) => a - b)
    .reduce<[number, number][]>((runs, day) => {
      const last = runs.at(-1)
      if (last?.[1] === day - 1) last[1] = day
      else runs.push([day, day])
      return runs
    }, [])

export const sameDays = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((day, index) => day === b[index])
