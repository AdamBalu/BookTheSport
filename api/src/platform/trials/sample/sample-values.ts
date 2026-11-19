import { BillingDocumentKind } from '../../../../generated/prisma'
import { LocalDate } from '../../../catalogue/availability/local-time'
import { SeriesPlan } from './sample-billing'
import { CatalogueSeed } from './sample-catalogue'
import { DEFAULT, RowSeed } from './sample-pricing'

/** Minutes of the local day. */
const H = (hour: number): number => hour * 60
/** Whole crowns → minor units. */
export const czk = (amount: number): number => Math.round(amount * 100)

export const WEEKDAYS = [1, 2, 3, 4, 5]
export const WEEKEND = [6, 7]
export const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7]
/** Sport in the Czech Republic: access to a sports facility at the reduced 12 % rate (assumed for every demo centre). */
export const SPORT_VAT_BP = 1200

type Week = CatalogueSeed['week']

/** Monday–Friday and Saturday–Sunday hours. */
export const week = (weekday: [number, number], weekend: [number, number]): Week =>
  Object.fromEntries(
    EVERY_DAY.map((day) => {
      const [from, to] = day <= 5 ? weekday : weekend
      return [day, { opensMinute: H(from), closesMinute: H(to) }]
    }),
  )

/** The 2026/27 Czech public holidays from today on; `hours` null: closed all day. */
export const czechHolidays = (
  id: (kind: number, n: number) => string,
  hours: { from: number; to: number } | null,
  closedOnChristmasNewYearAndEaster: boolean,
): CatalogueSeed['holidays'] => {
  const open = hours === null ? null : { opensMinute: H(hours.from), closesMinute: H(hours.to) }
  const closed = closedOnChristmasNewYearAndEaster ? null : open
  const day = (n: number, dateFrom: LocalDate, reason: string, h: typeof open, dateTo: LocalDate = dateFrom) => ({
    id: id(5, n),
    dateFrom,
    dateTo,
    reason,
    hours: h,
  })
  return [
    day(1, '2026-11-17', 'Den boje za svobodu a demokracii', open),
    day(2, '2026-12-24', 'Vánoce', closed, '2026-12-26'),
    day(3, '2027-01-01', 'Nový rok', closed),
    day(4, '2027-03-26', 'Velký pátek', closed),
    day(5, '2027-03-29', 'Velikonoční pondělí', closed),
    day(6, '2027-05-01', 'Svátek práce', open),
    day(7, '2027-05-08', 'Den vítězství', open),
    day(8, '2027-07-05', 'Den slovanských věrozvěstů', open),
    day(9, '2027-07-06', 'Den upálení mistra Jana Husa', open),
    day(10, '2027-09-28', 'Den české státnosti', open),
    day(11, '2027-10-28', 'Den vzniku samostatného československého státu', open),
  ]
}

/** One price row: the default group's price and, where the centre gives one, the students' (whole crowns). */
export const priceRow = (
  weekdays: number[],
  [from, to]: [number, number],
  all: number,
  students: { groupId: string; amount: number } | null = null,
): RowSeed => ({
  weekdays,
  publicHoliday: false,
  startMinute: H(from),
  endMinute: H(to),
  prices: { [DEFAULT]: czk(all), ...(students ? { [students.groupId]: czk(students.amount) } : {}) },
})

/** The same prices on a public holiday, all day. */
export const holidayRow = (row: RowSeed): RowSeed => ({ ...row, weekdays: [], publicHoliday: true })

/** Receipts, invoices and credit notes under the centre's own prefix. */
export const series = (prefix: string): SeriesPlan => ({
  [BillingDocumentKind.receipt]: { pattern: `${prefix}-{YYYY}-{NNNNNN}`, first: 1 },
  [BillingDocumentKind.invoice]: { pattern: `${prefix}F{YYYY}-{NNNN}`, first: 1 },
  [BillingDocumentKind.credit_note]: { pattern: `${prefix}D{YYYY}-{NNNN}`, first: 1 },
})

/** Made-up desk customers of a demo or trial centre: names only, phones from the seed's own +420 604 7xx range. */
export const DEMO_PEOPLE: readonly string[] = [
  'Petr Horák',
  'Lucie Marková',
  'Tomáš Dvořák',
  'Kateřina Pokorná',
  'Martin Král',
  'Veronika Benešová',
  'Jakub Novotný',
  'Barbora Kučerová',
]
