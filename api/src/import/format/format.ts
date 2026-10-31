import { CONFIG_FILES } from './files/config'
import { HOLDING_FILES } from './files/holdings'
import { BOOKING_FILES, MONEY_FILES } from './files/money-and-bookings'
import { PEOPLE_FILES } from './files/people'
import { FormatFile, ImportCurrency } from './format.types'

/** Minor units per currency: both centre currencies have two decimals (NFR-9). */
export const CURRENCY_DECIMALS: Record<ImportCurrency, number> = { CZK: 2, EUR: 2 }

export const csvFileName = (file: string): string => `${file}.csv`

/**
 * The one declaration of the canonical format (data-migration design §3): commit order, types, classes. The validator, the
 * templates and the field guide all read it, so they cannot drift. Names §13 reserves are declared `pending`.
 */
export const FORMAT_FILES: readonly FormatFile[] = [
  ...CONFIG_FILES,
  ...PEOPLE_FILES,
  ...HOLDING_FILES,
  ...BOOKING_FILES,
  ...MONEY_FILES,
]
