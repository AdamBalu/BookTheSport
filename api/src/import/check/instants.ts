import { instantAt, localPartsOf } from '../../catalogue/availability/local-time'

const LOCAL_INSTANT = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/
const MINUTE_MS = 60_000
const MINUTES_PER_HOUR = 60
/** Every clock change in use moves it by one of these (Lord Howe by half an hour). */
const CLOCK_CHANGES_MIN = [30, 60, 120]

export type InstantReading =
  | { instant: Date; local: 'unique' | 'ambiguous' }
  /** Design §3.1: the wall clock of that night never showed this time. */
  | { instant: null; local: 'missing' }

/**
 * Data migration design §3.1: an instant with an offset as it says, a local `YYYY-MM-DDTHH:mm` on the centre's wall clock.
 * The shape was checked by `validateRow`. An ambiguous local time takes the first occurrence.
 */
export const readInstant = (text: string, timezone: string): InstantReading => {
  const local = LOCAL_INSTANT.exec(text)
  if (!local) return { instant: new Date(text), local: 'unique' }
  const [, date = '', hours = '', minutes = ''] = local
  const minute = Number(hours) * MINUTES_PER_HOUR + Number(minutes)
  const instant = instantAt(date, minute, timezone)
  const shows = (at: Date): boolean => {
    const parts = localPartsOf(at, timezone)
    return parts.date === date && parts.minute === minute
  }
  if (!shows(instant)) return { instant: null, local: 'missing' }
  const repeats = CLOCK_CHANGES_MIN.some((change) => shows(new Date(instant.getTime() + change * MINUTE_MS)))
  return { instant, local: repeats ? 'ambiguous' : 'unique' }
}
