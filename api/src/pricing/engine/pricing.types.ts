/**
 * The pricing engine's contract (pricing design §6, ADR-0043): the inputs of `quote(config, request, now)` and its
 * result, the PRC-7 snapshot customer-booking stores (§6.4). Plain unions, no generated client: the service maps the
 * Prisma enums onto them (structurally compatible). Money is integer minor units of the centre currency, VAT included.
 */
import type { LocalDate } from '../../catalogue/availability/local-time'

export type { LocalDate }

type Surface = 'clay' | 'carpet' | 'concrete' | 'hard' | 'artificial_grass' | 'wood' | 'sand' | 'other'
export type ChargeUnit = 'per_booking' | 'per_hour'
export type PriceUnit = 'per_hour' | 'per_slot'
export type Currency = 'CZK' | 'EUR'
/** Why a slot has no price: no list covers it, no row of the list covers it, or no group has a cell (drafts only). */
export type UnpricedReason = 'no_price_list' | 'no_price_row' | 'no_price'

/** A day set × a band (minutes of the local day, start inclusive, end exclusive); cells by group id. */
export interface PricingRow {
  /** null: an unsaved row (preview). */
  id: string | null
  weekdays: readonly number[]
  publicHoliday: boolean
  startMinute: number
  endMinute: number
  cells: ReadonlyMap<string, number>
}

/** A conditional charge of a list (PRC-6); a null condition matches any resource. The same for every group. */
export interface PricingSurcharge {
  /** null: an unsaved surcharge (preview). */
  id: number | null
  name: string
  amountMinor: number
  unit: ChargeUnit
  weekdays: readonly number[]
  /** Also on public holidays, whatever their weekday. */
  publicHoliday: boolean
  fromMinute: number
  toMinute: number
  appliesIndoor: boolean | null
  appliesFloodlit: boolean | null
  appliesSurface: Surface | null
}

export interface PricingList {
  id: string
  validFrom: LocalDate
  /** Inclusive; null: open-ended. */
  validTo: LocalDate | null
  unit: PriceUnit
  vatRateBp: number
  /** null: any surface / any indoor flag (RES-8). */
  surfaceFilter: Surface | null
  indoorFilter: boolean | null
  rows: readonly PricingRow[]
  surcharges: readonly PricingSurcharge[]
}

export interface PricingGroup {
  id: string
  sortOrder: number
  isDefault: boolean
}

interface PricingAddOn {
  id: string
  name: string
  unit: ChargeUnit
  priceMinor: number
  /** null: the rate of the list pricing the first slot. */
  vatRateBp: number | null
}

/** VOU-2 (pricing design §6.5, passes design §2.5): percent in basis points, an amount in minor units; `id` is the rule's. */
export interface DiscountInput {
  id: string
  kind: 'percent' | 'amount'
  value: number
  stackable: boolean
  appliesTo: 'court_time'
  /** What the line shows beside the web's word for a discount; never the code. */
  name: string | null
}

export interface PricingConfig {
  timezone: string
  currency: Currency
  activity: { id: string; slotMinutes: number }
  resource: { id: string; surface: Surface | null; indoor: boolean; floodlights: boolean }
  publicHolidays: ReadonlySet<LocalDate>
  /** The booked activity's published candidates; preview: the one inline list. */
  priceLists: readonly PricingList[]
  /** Every group of the centre, archived ones included (their memberships run their course). */
  groups: readonly PricingGroup[]
  /** The requested add-ons. */
  addOns: readonly PricingAddOn[]
  discounts: readonly DiscountInput[]
}

export interface QuoteMembership {
  groupId: string
  validFrom: LocalDate
  /** Inclusive; null: permanent. */
  validUntil: LocalDate | null
  /** Counts only when at or before `now`. */
  revokedAt: Date | null
}

export interface QuoteRequest {
  startsAt: Date
  /** A positive multiple of `slotMinutes` (checked by the service). */
  minutes: number
  addOns: readonly { addOnId: string; quantity: number }[]
  /** No memberships: the default group alone (a guest or a walk-in). */
  customer: { memberships: readonly QuoteMembership[] }
  /** PRC-11 (P4) widens it. */
  bookingKind: 'single'
}

interface PriceBand {
  weekdays: readonly number[]
  publicHoliday: boolean
  startMinute: number
  endMinute: number
}

/** Consecutive slots with equal list, row, group and cell (design §6.1 step 4). */
export interface CourtTimeLine {
  kind: 'court_time'
  priceListId: string
  priceRowId: string | null
  groupId: string
  band: PriceBand
  startsAt: Date
  endsAt: Date
  minutes: number
  unit: PriceUnit
  unitPriceMinor: number
  amountMinor: number
  vatRateBp: number
}

export interface SurchargeLine {
  kind: 'surcharge'
  priceListId: string
  surchargeId: number | null
  name: string
  unit: ChargeUnit
  /** `per_hour`: the matched minutes; `per_booking`: null. */
  minutes: number | null
  unitPriceMinor: number
  amountMinor: number
  vatRateBp: number
}

export interface AddOnLine {
  kind: 'add_on'
  addOnId: string
  name: string
  unit: ChargeUnit
  quantity: number
  unitPriceMinor: number
  amountMinor: number
  vatRateBp: number
}

/** Negative: what a rule takes off the court time, at the court time's VAT rate (design §6.5). */
export interface DiscountLine {
  kind: 'discount'
  discountRuleId: string
  name: string | null
  unitPriceMinor: number
  amountMinor: number
  vatRateBp: number
}

export type QuoteLine = CourtTimeLine | SurchargeLine | AddOnLine | DiscountLine

/** VAT of one rate over the whole quote (design §2.5). */
export interface VatAmount {
  rateBp: number
  grossMinor: number
  vatMinor: number
}

/** One slot's share of its court-time line (largest remainder, so the shares sum to the line exactly). */
export interface QuoteSlot {
  startsAt: Date
  endsAt: Date
  amountMinor: number
  groupId: string
}

/** A `Date` in the trace: an ISO 8601 instant string, so the trace is stored as JSON unchanged. */
type Instant = string

/** A line as the trace stores it: its instants as ISO strings. */
type TraceLine<T> = { [K in keyof T]: T[K] extends Date ? Instant : T[K] }

/**
 * What a quote was computed from and how (design §6.4), stored as `Booking.pricingTrace` by customer-booking. No
 * personal data: memberships are group ids and dates only.
 */
export interface PricingTraceV1 {
  v: 1
  quotedAt: Instant
  timezone: string
  currency: Currency
  activityId: string
  resource: { id: string; surface: Surface | null; indoor: boolean; floodlights: boolean }
  holidays: LocalDate[]
  memberships: { groupId: string; validFrom: LocalDate; validUntil: LocalDate | null }[]
  slots: {
    startsAt: Instant
    date: LocalDate
    minute: number
    priceListId: string
    priceRowId: string | null
    groupId: string
    cellMinor: number
  }[]
  surcharges: { priceListId: string; surchargeId: number | null; matchedMinutes: number }[]
  addOns: { addOnId: string; quantity: number }[]
  lines: (TraceLine<CourtTimeLine> | SurchargeLine | AddOnLine | DiscountLine)[]
  totals: { totalMinor: number; regularTotalMinor: number; vat: VatAmount[] }
}

export interface Quote {
  currency: Currency
  totalMinor: number
  /** The default group alone: the desk's "Běžná cena". */
  regularTotalMinor: number
  lines: QuoteLine[]
  vat: VatAmount[]
  slots: QuoteSlot[]
  /** The groups whose prices the court-time lines use, default first, then by `sortOrder`. */
  appliedGroupIds: string[]
  trace: PricingTraceV1
  /** sha256 (hex) of the canonical JSON of `{ v: 1, currency, lines without names, totalMinor }`. */
  fingerprint: string
  quotedAt: Date
}

export type QuoteOutcome =
  { ok: true; quote: Quote } | { ok: false; reason: UnpricedReason; date: LocalDate; minute: number }
