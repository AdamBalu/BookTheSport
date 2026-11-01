import { addDays, LocalDate, subtractMonths } from '../../catalogue/availability/local-time'

/** The centre's currencies, named here so the rules stay free of the generated client (depcruise `credit-rules-pure`). */
type CreditCurrency = 'CZK' | 'EUR'

/** What a top-up may be (`CentreSettings`, credit design §2.3). */
export interface TopUpRules {
  presetsMinor: readonly number[]
  customAllowed: boolean
  customMinMinor: number | null
  customMaxMinor: number | null
}

/** `off`: the centre offers no top-up at all (409), `invalid`: not this amount (400). */
type TopUpVerdict = 'valid' | 'invalid' | 'off'

/** The minor units of one whole currency unit: a top-up is a whole number of them, so a cash one never rounds. */
const WHOLE_UNIT_MINOR: Record<CreditCurrency, number> = { CZK: 100, EUR: 100 }

/** The drawn figures a centre starts from when it first allows a custom amount (credit design §4). */
const CUSTOM_RANGE: Record<CreditCurrency, { minMinor: number; maxMinor: number }> = {
  CZK: { minMinor: 10_000, maxMinor: 2_000_000 },
  EUR: { minMinor: 500, maxMinor: 100_000 },
}

/** How long before the expiry date the warning goes out, and how long a sent one must stand before money lapses. */
const WARNING_DAYS = 30

/** No presets and no custom amount means top-ups are off, and the screens and sentences offer none (credit design §2.3). */
export const topUpsOn = (rules: TopUpRules): boolean => rules.presetsMinor.length > 0 || rules.customAllowed

/** One rule for the customer and the reception (credit design §2.3). */
export function validTopUpAmount(rules: TopUpRules, amountMinor: number, currency: CreditCurrency): TopUpVerdict {
  if (!topUpsOn(rules)) return 'off'
  if (!Number.isSafeInteger(amountMinor) || amountMinor % WHOLE_UNIT_MINOR[currency] !== 0) return 'invalid'
  if (rules.presetsMinor.includes(amountMinor)) return 'valid'
  const { customAllowed, customMinMinor: min, customMaxMinor: max } = rules
  return customAllowed && min !== null && max !== null && amountMinor >= min && amountMinor <= max ? 'valid' : 'invalid'
}

export function creditDefaults(currency: CreditCurrency): { minMinor: number; maxMinor: number } {
  return CUSTOM_RANGE[currency]
}

/**
 * The last day of the credit (credit design §2.8): the anchor's centre-local date plus N months. A day the target month
 * does not have clamps to its last. The credit lapses at the end of that local day.
 */
export function expiresOn(anchorDate: LocalDate, months: number): LocalDate {
  return subtractMonths(anchorDate, -months)
}

/**
 * The day the money really lapses, the one date the job, the mail and the wallet state (credit design §2.8, as corrected in
 * the Credit plan): the day after the last day, but never sooner than 30 days after the warning went out. A warning not
 * sent yet can go out today at the earliest.
 */
export function lapsesOn(lastDay: LocalDate, sentOn: LocalDate | null, today: LocalDate): LocalDate {
  const dayAfter = addDays(lastDay, 1)
  const warned = addDays(sentOn ?? today, WARNING_DAYS)
  return dayAfter > warned ? dayAfter : warned
}

/** The warning for this `expiresOn`, if one was written; `sentOn` is the centre-local day it really went out, or null. */
interface ExpiryInput {
  today: LocalDate
  expiresOn: LocalDate | null
  warning: { sentOn: LocalDate | null } | null
}

/**
 * The table of credit design §2.8. Money lapses only on a warning sent at least 30 days ago for this very date; a late
 * rule or an old anchor therefore only starts the 30 days. A warning that is pending, failed or skipped proves nothing.
 */
export function expiryAction({ today, expiresOn: lastDay, warning }: ExpiryInput): 'none' | 'warn' | 'expire' {
  if (lastDay === null) return 'none'
  if (warning === null) return today >= addDays(lastDay, -WARNING_DAYS) ? 'warn' : 'none'
  const { sentOn } = warning
  return sentOn !== null && today >= lapsesOn(lastDay, sentOn, today) ? 'expire' : 'none'
}
