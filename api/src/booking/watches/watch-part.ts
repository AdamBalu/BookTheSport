/** The parts of a day a customer can watch (BKG-16); the values of the generated `WatchPart` enum. */
export type WatchPartName = 'all_day' | 'afternoon' | 'evening'

/** A part's window in minutes of the local day, `[startMinute, endMinute)`. */
export interface WatchWindow {
  startMinute: number
  endMinute: number
}

/** Design §2.8 (architect's call 6): afternoon 12:00–17:00, evening 17:00–24:00. */
const WINDOWS: Readonly<Record<WatchPartName, WatchWindow>> = {
  all_day: { startMinute: 0, endMinute: 1440 },
  afternoon: { startMinute: 720, endMinute: 1020 },
  evening: { startMinute: 1020, endMinute: 1440 },
}

/** Whether `[startMinute, endMinute)` of the watched day overlaps the part's window. Pure. */
export function overlapsWatch(part: WatchPartName, window: WatchWindow): boolean {
  const { startMinute, endMinute } = WINDOWS[part]
  return window.startMinute < endMinute && window.endMinute > startMinute
}

/** Whether a start at `minute` of the watched day lies in the part's window (a watch is needed only without one). */
export function startsInWatch(part: WatchPartName, minute: number): boolean {
  const { startMinute, endMinute } = WINDOWS[part]
  return minute >= startMinute && minute < endMinute
}
