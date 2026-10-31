/**
 * The one price computation (pricing design §6, ADR-0043). Pure: the same inputs give the same output, byte for
 * byte; `now` serves only revocation and `quotedAt`. The booking is cut into slots of the activity's `slotMinutes`,
 * each localised through `local-time.ts` (DST-correct, midnight crossing allowed), priced by its own list, row and group
 * (§6.1), then surcharges, add-ons, the discount stage (§6.5), totals and VAT (§6.2), trace and fingerprint
 * (§6.4).
 */
import { localPartsOf, weekdayOf } from '../../catalogue/availability/local-time'
import { fingerprintOf } from './fingerprint'
import { roundHalfUp, vatBreakdown } from './money'
import { LocalSlot, matchPriceList, matchRow, surchargeApplies } from './price-list.match'
import type {
  AddOnLine,
  CourtTimeLine,
  DiscountInput,
  DiscountLine,
  LocalDate,
  PricingConfig,
  PricingGroup,
  PricingList,
  PricingRow,
  PricingTraceV1,
  QuoteLine,
  QuoteMembership,
  QuoteOutcome,
  QuoteRequest,
  QuoteSlot,
  SurchargeLine,
  UnpricedReason,
} from './pricing.types'

const MINUTE_MS = 60_000
const HOUR_MINUTES = 60
const BP = 10_000

interface Slot {
  startsAt: Date
  endsAt: Date
  local: LocalSlot
}

/** A slot with the list, row and group that price it (§6.1 steps 1–3). */
interface PricedSlot extends Slot {
  list: PricingList
  row: PricingRow
  groupId: string
  cellMinor: number
}

interface Unpriced {
  ok: false
  reason: UnpricedReason
  date: LocalDate
  minute: number
}
type SlotPricing = { ok: true; slots: PricedSlot[] } | Unpriced

const unpriced = (reason: UnpricedReason, slot: Slot): Unpriced => ({
  ok: false,
  reason,
  date: slot.local.date,
  minute: slot.local.minute,
})

const sum = (lines: readonly { amountMinor: number }[]): number => lines.reduce((total, l) => total + l.amountMinor, 0)

/** Default first, then `sortOrder`, then id: the order ties are broken in (PRC-4). */
const byPrecedence = (a: PricingGroup, b: PricingGroup): number =>
  Number(b.isDefault) - Number(a.isDefault) || a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** A membership counts on the date of play (ERD Choice 37), unless it was revoked by `now`. */
const isValidOn = (membership: QuoteMembership, date: LocalDate): boolean =>
  membership.validFrom <= date && (membership.validUntil === null || date <= membership.validUntil)

function slotsOf(config: PricingConfig, request: QuoteRequest): Slot[] {
  const { slotMinutes } = config.activity
  if (!Number.isInteger(request.minutes) || request.minutes <= 0 || request.minutes % slotMinutes !== 0)
    throw new Error(
      `${String(request.minutes)} minutes is not a positive multiple of the ${String(slotMinutes)}-minute slot.`,
    )
  return Array.from({ length: request.minutes / slotMinutes }, (_, i) => {
    const startsAt = new Date(request.startsAt.getTime() + i * slotMinutes * MINUTE_MS)
    const { date, minute } = localPartsOf(startsAt, config.timezone)
    return {
      startsAt,
      endsAt: new Date(startsAt.getTime() + slotMinutes * MINUTE_MS),
      local: { date, minute, weekday: weekdayOf(date), holiday: config.publicHolidays.has(date) },
    }
  })
}

/** Per slot: the list, the row, and the lowest price of the eligible groups (an empty cell = the default's price). */
function priceSlots(
  config: PricingConfig,
  slots: readonly Slot[],
  memberships: readonly QuoteMembership[],
): SlotPricing {
  const groups = [...config.groups].sort(byPrecedence)
  const defaultGroup = groups.find((group) => group.isDefault)
  const priced: PricedSlot[] = []
  for (const slot of slots) {
    const list = matchPriceList(config.priceLists, config.resource, slot.local.date)
    if (!list) return unpriced('no_price_list', slot)
    const row = matchRow(list, slot.local)
    if (!row) return unpriced('no_price_row', slot)
    const defaultCell = defaultGroup === undefined ? undefined : row.cells.get(defaultGroup.id)
    let best: { groupId: string; cellMinor: number } | null = null
    for (const group of groups) {
      const eligible =
        group.isDefault || memberships.some((m) => m.groupId === group.id && isValidOn(m, slot.local.date))
      const cellMinor = eligible ? (row.cells.get(group.id) ?? defaultCell) : undefined
      // Strictly lower: on a tie the group earlier in precedence (the default first) keeps the slot.
      if (cellMinor !== undefined && (best === null || cellMinor < best.cellMinor))
        best = { groupId: group.id, cellMinor }
    }
    if (!best) return unpriced('no_price', slot)
    priced.push({ ...slot, list, row, ...best })
  }
  return { ok: true, slots: priced }
}

/** `amount` over `count` slots by largest remainder: equal shares, the remainder to the earliest slots. */
function splitAmount(amount: number, count: number): number[] {
  const base = Math.floor(amount / count)
  const remainder = amount - base * count
  return Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0))
}

/** Consecutive slots with equal list, row, group and cell form one line (§6.1 step 4), split back into `slots[]`. */
function courtTime(
  config: PricingConfig,
  priced: readonly PricedSlot[],
): { lines: CourtTimeLine[]; slots: QuoteSlot[] } {
  const runs: PricedSlot[][] = []
  for (const slot of priced) {
    const run = runs.at(-1)
    const last = run?.at(-1)
    const same =
      last?.list === slot.list &&
      last.row === slot.row &&
      last.groupId === slot.groupId &&
      last.cellMinor === slot.cellMinor
    if (run && last && same) run.push(slot)
    else runs.push([slot])
  }
  const lines: CourtTimeLine[] = []
  const slots: QuoteSlot[] = []
  for (const run of runs) {
    const [first] = run
    const last = run[run.length - 1]
    if (!first || !last) continue
    const minutes = run.length * config.activity.slotMinutes
    const amountMinor =
      first.list.unit === 'per_hour'
        ? roundHalfUp(first.cellMinor * minutes, HOUR_MINUTES)
        : first.cellMinor * run.length
    lines.push({
      kind: 'court_time',
      priceListId: first.list.id,
      priceRowId: first.row.id,
      groupId: first.groupId,
      band: {
        weekdays: [...first.row.weekdays],
        publicHoliday: first.row.publicHoliday,
        startMinute: first.row.startMinute,
        endMinute: first.row.endMinute,
      },
      startsAt: first.startsAt,
      endsAt: last.endsAt,
      minutes,
      unit: first.list.unit,
      unitPriceMinor: first.cellMinor,
      amountMinor,
      vatRateBp: first.list.vatRateBp,
    })
    splitAmount(amountMinor, run.length).forEach((share, i) => {
      const slot = run[i]
      if (slot) slots.push({ startsAt: slot.startsAt, endsAt: slot.endsAt, amountMinor: share, groupId: slot.groupId })
    })
  }
  return { lines, slots }
}

/** Each slot's list's surcharges (§6.2 step 2): one line per surcharge, in the order they first apply. */
function surcharges(
  config: PricingConfig,
  priced: readonly PricedSlot[],
): { line: SurchargeLine; matchedMinutes: number }[] {
  const matched = new Map<PricingList['surcharges'][number], { list: PricingList; slots: number }>()
  for (const slot of priced) {
    for (const surcharge of slot.list.surcharges) {
      if (!surchargeApplies(surcharge, config.resource, slot.local)) continue
      const entry = matched.get(surcharge) ?? { list: slot.list, slots: 0 }
      entry.slots += 1
      matched.set(surcharge, entry)
    }
  }
  return [...matched.entries()].map(([surcharge, { list, slots }]) => {
    const minutes = slots * config.activity.slotMinutes
    const perHour = surcharge.unit === 'per_hour'
    const line: SurchargeLine = {
      kind: 'surcharge',
      priceListId: list.id,
      surchargeId: surcharge.id,
      name: surcharge.name,
      unit: surcharge.unit,
      minutes: perHour ? minutes : null,
      unitPriceMinor: surcharge.amountMinor,
      amountMinor: perHour ? roundHalfUp(surcharge.amountMinor * minutes, HOUR_MINUTES) : surcharge.amountMinor,
      vatRateBp: list.vatRateBp,
    }
    return { line, matchedMinutes: minutes }
  })
}

/** §6.2 step 3, in the order requested; without a rate of its own an add-on takes the first slot's list rate. */
function addOns(config: PricingConfig, request: QuoteRequest, fallbackVatRateBp: number): AddOnLine[] {
  return request.addOns.map(({ addOnId, quantity }) => {
    const addOn = config.addOns.find((candidate) => candidate.id === addOnId)
    if (!addOn) throw new Error(`The add-on ${addOnId} is missing from the pricing config.`)
    return {
      kind: 'add_on',
      addOnId,
      name: addOn.name,
      unit: addOn.unit,
      quantity,
      unitPriceMinor: addOn.priceMinor,
      amountMinor:
        addOn.unit === 'per_hour'
          ? roundHalfUp(addOn.priceMinor * request.minutes * quantity, HOUR_MINUTES)
          : addOn.priceMinor * quantity,
      vatRateBp: addOn.vatRateBp ?? fallbackVatRateBp,
    }
  })
}

/**
 * A rule's amount as negative lines: one in the ordinary case. Court time at two VAT rates (lists that change at
 * midnight) takes it in proportion, so neither rate's gross can go below zero.
 */
function linesOfRule(discount: DiscountInput, amountMinor: number, court: readonly CourtTimeLine[]): DiscountLine[] {
  const byRate = new Map<number, number>()
  for (const line of court) byRate.set(line.vatRateBp, (byRate.get(line.vatRateBp) ?? 0) + line.amountMinor)
  const subtotal = sum(court)
  let grossLeft = subtotal
  let left = amountMinor
  return [...byRate.entries()].flatMap(([vatRateBp, gross]) => {
    const share = grossLeft === gross ? left : Math.min(left, roundHalfUp(amountMinor * gross, subtotal))
    grossLeft -= gross
    left -= share
    if (share === 0) return []
    return [
      {
        kind: 'discount',
        discountRuleId: discount.id,
        name: discount.name,
        unitPriceMinor: -share,
        amountMinor: -share,
        vatRateBp,
      } satisfies DiscountLine,
    ]
  })
}

/**
 * §6.5: each rule on the court-time subtotal (percent half up, an amount capped); stackable ones summed; the larger of
 * that sum and the best single non-stackable applies, capped at the subtotal; negative lines per applied rule.
 */
function discountLines(config: PricingConfig, court: readonly CourtTimeLine[]): DiscountLine[] {
  const subtotal = sum(court)
  if (subtotal === 0) return []
  const computed = config.discounts.map((discount) => ({
    discount,
    amountMinor:
      discount.kind === 'percent'
        ? Math.min(roundHalfUp(subtotal * discount.value, BP), subtotal)
        : Math.min(discount.value, subtotal),
  }))
  const stackable = computed.filter(({ discount }) => discount.stackable)
  const best = computed
    .filter(({ discount }) => !discount.stackable)
    .reduce<(typeof computed)[number] | null>((a, b) => (a === null || b.amountMinor > a.amountMinor ? b : a), null)
  const applied = best !== null && best.amountMinor > sum(stackable) ? [best] : stackable
  let left = subtotal
  return applied.flatMap(({ discount, amountMinor }) => {
    const capped = Math.min(amountMinor, left)
    left -= capped
    return linesOfRule(discount, capped, court)
  })
}

/** The groups whose prices the court-time lines use, in precedence order. */
function appliedGroups(config: PricingConfig, lines: readonly CourtTimeLine[]): string[] {
  const used = new Set(lines.map((line) => line.groupId))
  return [...config.groups]
    .sort(byPrecedence)
    .filter((group) => used.has(group.id))
    .map((group) => group.id)
}

const traceLine = (line: QuoteLine): PricingTraceV1['lines'][number] =>
  line.kind === 'court_time'
    ? {
        ...line,
        band: { ...line.band, weekdays: [...line.band.weekdays] },
        startsAt: line.startsAt.toISOString(),
        endsAt: line.endsAt.toISOString(),
      }
    : { ...line }

export function quote(config: PricingConfig, request: QuoteRequest, now: Date): QuoteOutcome {
  const slots = slotsOf(config, request)
  const memberships = request.customer.memberships.filter((m) => m.revokedAt === null || m.revokedAt > now)
  const own = priceSlots(config, slots, memberships)
  if (!own.ok) return own
  // The default group alone: published lists always have its cell; a draft without it is unpriced (preview).
  const regular = priceSlots(config, slots, [])
  if (!regular.ok) return regular

  const court = courtTime(config, own.slots)
  const [firstSlot] = own.slots
  if (!firstSlot) throw new Error('A quote has at least one slot.')
  const matchedSurcharges = surcharges(config, own.slots)
  const undiscounted: QuoteLine[] = [
    ...court.lines,
    ...matchedSurcharges.map(({ line }) => line),
    ...addOns(config, request, firstSlot.list.vatRateBp),
  ]
  const lines: QuoteLine[] = [...undiscounted, ...discountLines(config, court.lines)]
  const totalMinor = sum(lines)
  // "Běžná cena" is the default group's price with no code.
  const regularTotalMinor = sum(undiscounted) - sum(court.lines) + sum(courtTime(config, regular.slots).lines)
  const vat = vatBreakdown(lines)

  const trace: PricingTraceV1 = {
    v: 1,
    quotedAt: now.toISOString(),
    timezone: config.timezone,
    currency: config.currency,
    activityId: config.activity.id,
    resource: { ...config.resource },
    holidays: [...new Set(slots.filter((s) => s.local.holiday).map((s) => s.local.date))],
    memberships: memberships
      .filter((m) => config.groups.some((group) => group.id === m.groupId))
      .map(({ groupId, validFrom, validUntil }) => ({ groupId, validFrom, validUntil })),
    slots: own.slots.map((slot) => ({
      startsAt: slot.startsAt.toISOString(),
      date: slot.local.date,
      minute: slot.local.minute,
      priceListId: slot.list.id,
      priceRowId: slot.row.id,
      groupId: slot.groupId,
      cellMinor: slot.cellMinor,
    })),
    surcharges: matchedSurcharges.map(({ line, matchedMinutes }) => ({
      priceListId: line.priceListId,
      surchargeId: line.surchargeId,
      matchedMinutes,
    })),
    addOns: request.addOns.map(({ addOnId, quantity }) => ({ addOnId, quantity })),
    lines: lines.map(traceLine),
    totals: { totalMinor, regularTotalMinor, vat },
  }
  return {
    ok: true,
    quote: {
      currency: config.currency,
      totalMinor,
      regularTotalMinor,
      lines,
      vat,
      slots: court.slots,
      appliedGroupIds: appliedGroups(config, court.lines),
      trace,
      fingerprint: fingerprintOf(config.currency, lines, totalMinor),
      quotedAt: now,
    },
  }
}
