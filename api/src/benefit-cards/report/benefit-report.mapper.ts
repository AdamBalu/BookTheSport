import { Injectable } from '@nestjs/common'

import { BookingStatus, Prisma } from '../../../generated/prisma'
import { localPartsOf } from '../../catalogue/availability/local-time'
import { BenefitReportActivityDto, BenefitReportDto, BenefitReportProviderDto } from './benefit-report.dto'
import { VisitRow } from './visits-csv'

/** A use with what the report and the file show of it. Ids, counts and catalogue names: no customer data. */
export const REPORT_USE_SELECT = {
  providerId: true,
  cardsUsed: true,
  coveredMinutes: true,
  coveredMinor: true,
  provider: { select: { name: true } },
  booking: {
    select: {
      id: true,
      status: true,
      startsAt: true,
      endsAt: true,
      activityId: true,
      activity: { select: { name: true, sortOrder: true } },
      resource: { select: { name: true } },
    },
  },
} satisfies Prisma.BenefitCardUseSelect

export type ReportUseRow = Prisma.BenefitCardUseGetPayload<{ select: typeof REPORT_USE_SELECT }>

/** A booking the desk checked in, so its confirmed use may be a visit. */
export const VISIT_STATUSES: readonly BookingStatus[] = [BookingStatus.checked_in, BookingStatus.completed]
const PENDING_STATUSES: readonly BookingStatus[] = [BookingStatus.confirmed_unpaid, BookingStatus.confirmed_paid]

type Totals = ReadonlyMap<string | null, number>

export interface ReportExtra {
  month: string
  now: Date
  /** Each visit's whole price by booking id. */
  totals: Totals
}

export interface VisitRowsExtra {
  timezone: string
  totals: Totals
}

type UseKind = 'visit' | 'no_show' | 'unresolved'

/** Design §2.7. A use that is none of these (0 cards, not over yet, a cancelled court) is not in the report at all. */
function kindOf({ cardsUsed, booking }: ReportUseRow, now: Date): UseKind | null {
  if (booking.status === BookingStatus.no_show) return 'no_show'
  if (cardsUsed !== null && cardsUsed > 0 && VISIT_STATUSES.includes(booking.status)) return 'visit'
  if (cardsUsed === null && PENDING_STATUSES.includes(booking.status) && booking.endsAt <= now) return 'unresolved'
  return null
}

const remainderOf = (use: ReportUseRow, totals: Totals): number =>
  (totals.get(use.booking.id) ?? 0) - (use.coveredMinor ?? 0)

const addTo = (
  row: BenefitReportActivityDto | BenefitReportProviderDto,
  use: ReportUseRow,
  kind: UseKind,
  totals: Totals,
): void => {
  if (kind === 'no_show') row.noShows += 1
  if (kind !== 'visit') return
  row.visits += 1
  row.cards += use.cardsUsed ?? 0
  row.remainderMinor += remainderOf(use, totals)
}

const NO_FIGURES = { visits: 0, cards: 0, noShows: 0, remainderMinor: 0 }

/** Design §2.7, §4.2: every figure of the report and the file's rows. Never touches the database. */
@Injectable()
export class BenefitReportMapper {
  /** Every provider with a counted use in the month, on or off, by name; its activities in the catalogue's order. */
  toDto(rows: readonly ReportUseRow[], { month, now, totals }: ReportExtra): BenefitReportDto {
    const providers = new Map<string, BenefitReportProviderDto>()
    const activities = new Map<string, BenefitReportActivityDto>()
    const counted = rows.flatMap((use) => {
      const kind = kindOf(use, now)
      return kind === null ? [] : [{ use, kind }]
    })
    // The sub-rows are pushed in the catalogue's order of activities.
    const ordered = [...counted].sort(
      (a, b) =>
        a.use.booking.activity.sortOrder - b.use.booking.activity.sortOrder ||
        a.use.booking.activityId.localeCompare(b.use.booking.activityId),
    )
    for (const { use, kind } of ordered) {
      const provider = providers.get(use.providerId) ?? {
        providerId: use.providerId,
        name: use.provider.name,
        ...NO_FIGURES,
        activities: [],
      }
      providers.set(use.providerId, provider)
      const { activityId, activity } = use.booking
      const key = `${use.providerId}:${activityId}`
      const existing = activities.get(key)
      const row = existing ?? { activityId, name: activity.name, ...NO_FIGURES }
      if (!existing) {
        activities.set(key, row)
        provider.activities.push(row)
      }
      addTo(provider, use, kind, totals)
      addTo(row, use, kind, totals)
    }
    return {
      month,
      unresolved: counted.filter(({ kind }) => kind === 'unresolved').length,
      providers: [...providers.values()].sort(
        (a, b) => a.name.localeCompare(b.name, 'cs') || a.providerId.localeCompare(b.providerId),
      ),
    }
  }

  /** One row per visit, in the given order. */
  toVisitRows(rows: readonly ReportUseRow[], { timezone, totals }: VisitRowsExtra): VisitRow[] {
    return rows.map((use) => {
      const { date, minute } = localPartsOf(use.booking.startsAt, timezone)
      return {
        date,
        start: `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`,
        activityName: use.booking.activity.name,
        courtName: use.booking.resource.name,
        providerName: use.provider.name,
        cards: use.cardsUsed ?? 0,
        minutes: use.coveredMinutes ?? 0,
        remainderMinor: remainderOf(use, totals),
      }
    })
  }
}
