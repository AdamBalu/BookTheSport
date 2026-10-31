import { OrderLineKind, Prisma } from '../../../generated/prisma'
import { CoverageCourt } from '../../benefit-cards/coverage/card-coverage'
import type { Quote } from '../../pricing/engine/pricing.types'
import { currentPriceLines, TOTAL_LINE_KINDS } from '../../sales/orders/orders.service'

const MINUTE_MS = 60_000
/**
 * What cards cover: the play, net of a code (step 1 of passes design §4.1 comes first). Add-ons are extras the customer
 * chose (benefit-cards design §2.3). An imported line is one sum with no split, so all of it is the play.
 */
const PLAY_LINE_KINDS: readonly OrderLineKind[] = [
  OrderLineKind.court_time,
  OrderLineKind.surcharge,
  OrderLineKind.imported,
  OrderLineKind.discount,
]

const sum = (lines: readonly { amountMinor: number }[]): number =>
  lines.reduce((total, line) => total + line.amountMinor, 0)

/** One priced court of a checkout: no booking while only priced, its booking at confirmation. */
interface PricedCourt {
  bookingId: string | null
  resourceId: string
  minutes: number
  quote: Pick<Quote, 'lines' | 'totalMinor'>
}

/** The checkout's courts as coverage sees them, in the given (display) order; nothing is settled before a booking. */
export function buildCoverageCourts(priced: readonly PricedCourt[]): CoverageCourt[] {
  return priced.map(({ bookingId, resourceId, minutes, quote }) => ({
    bookingId,
    resourceId,
    minutes,
    playMinor: sum(quote.lines.filter((line) => PLAY_LINE_KINDS.includes(line.kind))),
    totalMinor: quote.totalMinor,
    settledByOthersMinor: 0,
  }))
}

/** What `coverageCourtOf` reads of a booking. */
export const BOOKING_COVERAGE_SELECT = {
  id: true,
  startsAt: true,
  endsAt: true,
  resource: { select: { id: true } },
  orderLines: { select: { kind: true, revision: true, amountMinor: true } },
} satisfies Prisma.BookingSelect

type BookingCoverageRow = Prisma.BookingGetPayload<{ select: typeof BOOKING_COVERAGE_SELECT }>

/** A booking as coverage sees it (design §5.2): its current revision's play, its whole price, the others' settlements. */
export function coverageCourtOf(row: BookingCoverageRow, settledByOthersMinor: number): CoverageCourt {
  return {
    bookingId: row.id,
    resourceId: row.resource.id,
    minutes: Math.round((row.endsAt.getTime() - row.startsAt.getTime()) / MINUTE_MS),
    playMinor: sum(currentPriceLines(row.orderLines).filter((line) => PLAY_LINE_KINDS.includes(line.kind))),
    totalMinor: sum(row.orderLines.filter((line) => TOTAL_LINE_KINDS.includes(line.kind))),
    settledByOthersMinor,
  }
}
