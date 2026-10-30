import type { BookingActivityDto } from 'src/api/model'

// A chosen court the day's data confirms: its window and the api's own start instant (ADR-0037).
type PickedBlock = { id: string; name: string; start: number; minutes: number; startsAt: string }

// The selection: one activity and day, a block per court (the calendar's own times; time slots share one).
export type PickedSelection = { activity: BookingActivityDto; date: string; blocks: PickedBlock[] }

// G2: a block only books at an offered length; null when every block does.
export const lengthIssue = (offeredMinutes: readonly number[], blocks: readonly { minutes: number }[]) => {
  const shortest = Math.min(...offeredMinutes)
  const off = blocks.find((block) => !offeredMinutes.includes(block.minutes))
  if (!off) return null
  return off.minutes < shortest ? { kind: 'tooShort' as const, minutes: shortest } : { kind: 'lengths' as const }
}
