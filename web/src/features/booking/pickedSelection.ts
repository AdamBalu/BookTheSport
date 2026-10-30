import type { BookingActivityDto } from 'src/api/model'

// A selection the day's data confirms: its start as the api wrote it (ADR-0037) and its courts with their names.
export type PickedSelection = {
  activity: BookingActivityDto
  date: string
  start: number
  minutes: number
  startsAt: string
  courts: { id: string; name: string }[]
}

// G2: a calendar selection only books at an offered length; null when it does.
export const lengthIssue = (offeredMinutes: readonly number[], minutes: number) => {
  const shortest = Math.min(...offeredMinutes)
  if (offeredMinutes.includes(minutes)) return null
  return minutes < shortest ? { kind: 'tooShort' as const, minutes: shortest } : { kind: 'lengths' as const }
}
