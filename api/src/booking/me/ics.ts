/**
 * Bookings as one iCalendar file (RFC 5545; customer-booking design §5.3, §18.6, BKG-11): one `VEVENT` per booking, so a
 * multi-court order is one file. Pure (depcruise
 * `booking-free-time-pure`). Times are UTC (`…Z`), so no `VTIMEZONE` is needed; the file carries no QR token and no
 * personal data: the activity, the court and the centre's address only.
 */

/** The content lines are folded at 75 octets (RFC 5545 §3.1). */
const LINE_OCTETS = 75
const CRLF = '\r\n'

/** One booking: `UID <id>@<slug>` per booking, so an order's file and a booking's file update the same event. */
interface IcsEvent {
  id: string
  activityName: string
  resourceName: string
  startsAt: Date
  endsAt: Date
  /** `SEQUENCE`, from `icsSequenceOf`: a client that follows RFC 5546 keeps the old time without a higher one. */
  sequence: number
}

/** What `icsSequenceOf` reads of a booking: its highest order line revision. */
export const ICS_SEQUENCE_SELECT = {
  orderLines: { select: { revision: true }, orderBy: { revision: 'desc' as const }, take: 1 },
}

/** The booking's revision: 0 at confirmation, and each move adds one (reception-calendar design §2.4). */
export const icsSequenceOf = ({ orderLines }: { orderLines: readonly { revision: number }[] }): number =>
  orderLines[0]?.revision ?? 0

export interface IcsCalendar {
  /** The centre's slug: the UID's domain part, unique across centres. */
  centreSlug: string
  /** The centre's address lines (street, postal code and city, note); empty ones are left out. */
  addressLines: readonly string[]
  events: readonly IcsEvent[]
}

/** `20261112T180000Z`. */
const utc = (instant: Date): string =>
  instant
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')

/** TEXT escaping (RFC 5545 §3.3.11): backslash, semicolon, comma and line breaks. */
const escapeText = (value: string): string =>
  value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n')

/** Folds a content line at 75 octets without splitting a UTF-8 character; continuation lines start with a space. */
function fold(line: string): string {
  const parts: string[] = []
  let current = ''
  let octets = 0
  for (const char of line) {
    const size = Buffer.byteLength(char, 'utf8')
    const limit = parts.length === 0 ? LINE_OCTETS : LINE_OCTETS - 1
    if (octets + size > limit) {
      parts.push(current)
      current = ''
      octets = 0
    }
    current += char
    octets += size
  }
  parts.push(current)
  return parts.join(`${CRLF} `)
}

/** The `.ics` of the bookings: one `VEVENT` each, in the given order, CRLF line ends, folded lines. */
export function bookingsIcs(calendar: IcsCalendar, now: Date): string {
  const location = calendar.addressLines.map((line) => line.trim()).filter((line) => line.length > 0)
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//BookTheSport//Booking//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...calendar.events.flatMap((event) => [
      'BEGIN:VEVENT',
      `UID:${event.id}@${calendar.centreSlug}`,
      `DTSTAMP:${utc(now)}`,
      `SEQUENCE:${String(event.sequence)}`,
      `DTSTART:${utc(event.startsAt)}`,
      `DTEND:${utc(event.endsAt)}`,
      `SUMMARY:${escapeText(`${event.activityName} · ${event.resourceName}`)}`,
      ...(location.length > 0 ? [`LOCATION:${escapeText(location.join(', '))}`] : []),
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ]
  return lines.map(fold).join(CRLF) + CRLF
}
