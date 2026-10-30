/**
 * Which list, row and surcharges price one slot (pricing design §6.1 steps 1–2, §6.2 step 2). Pure: the slot arrives
 * localised (date, weekday, minute of the local day).
 */
import type { LocalDate, PricingConfig, PricingList, PricingRow, PricingSurcharge } from './pricing.types'

type Resource = PricingConfig['resource']

/** A slot as the centre's wall clock shows it. */
export interface LocalSlot {
  date: LocalDate
  weekday: number
  minute: number
  holiday: boolean
}

const filterMatches = (list: PricingList, resource: Resource): boolean =>
  (list.surfaceFilter === null || list.surfaceFilter === resource.surface) &&
  (list.indoorFilter === null || list.indoorFilter === resource.indoor)

/** Surface + indoor > surface > indoor > none (ERD Choice 39). */
const specificity = (list: PricingList): number =>
  (list.surfaceFilter === null ? 0 : 2) + (list.indoorFilter === null ? 0 : 1)

const coversDate = (list: PricingList, date: LocalDate): boolean =>
  list.validFrom <= date && (list.validTo === null || date <= list.validTo)

/**
 * The most specific list valid on `date` whose filters match the resource; the exclusion constraint makes it unique
 * among published lists (ties, possible only between fixtures, go to the lower id).
 */
export function matchPriceList(lists: readonly PricingList[], resource: Resource, date: LocalDate): PricingList | null {
  let best: PricingList | null = null
  for (const list of lists) {
    if (!coversDate(list, date) || !filterMatches(list, resource)) continue
    const better =
      best === null ||
      specificity(list) > specificity(best) ||
      (specificity(list) === specificity(best) && list.id < best.id)
    if (better) best = list
  }
  return best
}

/**
 * On a public holiday the list's holiday rows when it has any, otherwise the rows of the weekday; of those, the row
 * whose band contains the slot's start (a slot straddling a band boundary takes its start's band).
 */
export function matchRow(list: PricingList, slot: LocalSlot): PricingRow | null {
  const holidayRows = slot.holiday ? list.rows.filter((row) => row.publicHoliday) : []
  const candidates =
    holidayRows.length > 0 ? holidayRows : list.rows.filter((row) => row.weekdays.includes(slot.weekday))
  return candidates.find((row) => row.startMinute <= slot.minute && slot.minute < row.endMinute) ?? null
}

/**
 * The slot's weekday is listed (or its date is a public holiday and the surcharge has the flag: a weekday surcharge
 * still applies on a holiday of a listed weekday), its start is in `fromMinute`–`toMinute`, and every resource
 * condition matches.
 */
export function surchargeApplies(surcharge: PricingSurcharge, resource: Resource, slot: LocalSlot): boolean {
  return (
    (surcharge.weekdays.includes(slot.weekday) || (slot.holiday && surcharge.publicHoliday)) &&
    surcharge.fromMinute <= slot.minute &&
    slot.minute < surcharge.toMinute &&
    (surcharge.appliesIndoor === null || surcharge.appliesIndoor === resource.indoor) &&
    (surcharge.appliesFloodlit === null || surcharge.appliesFloodlit === resource.floodlights) &&
    (surcharge.appliesSurface === null || surcharge.appliesSurface === resource.surface)
  )
}
