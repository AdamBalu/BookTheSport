import { ColumnType, FormatColumn } from '../format.types'

const MAX_INT = 2_147_483_647

export const ID: ColumnType = { kind: 'id' }
export const BOOL: ColumnType = { kind: 'bool' }
export const DATE: ColumnType = { kind: 'date' }
export const INSTANT: ColumnType = { kind: 'instant' }
export const TIME: ColumnType = { kind: 'time' }
export const MONEY: ColumnType = { kind: 'money', negative: 'MONEY_NEGATIVE' }
export const SIGNED_MONEY: ColumnType = { kind: 'money', negative: 'allowed' }
export const WHOLE: ColumnType = { kind: 'int', min: 0, max: MAX_INT }
export const POSITIVE: ColumnType = { kind: 'int', min: 1, max: MAX_INT }
/** Basis points: 21 % is 2100. */
export const BASIS_POINTS: ColumnType = { kind: 'int', min: 0, max: 10_000 }
/** A recurring day of the year as a number: 1 March is 301. */
export const MONTH_DAY: ColumnType = { kind: 'int', min: 101, max: 1231 }

export const ref = (file: string): ColumnType => ({ kind: 'ref', file })
export const text = (max: number): ColumnType => ({ kind: 'text', max })
export const oneOf = (...values: string[]): ColumnType => ({ kind: 'enum', values, code: 'VALUE_NOT_ALLOWED' })

export const required = (name: string, type: ColumnType, cs: string, en: string): FormatColumn => ({
  name,
  type,
  required: true,
  guide: { cs, en },
})

export const optional = (name: string, type: ColumnType, cs: string, en: string): FormatColumn => ({
  name,
  type,
  required: false,
  guide: { cs, en },
})

export const idColumn = (): FormatColumn => required('id', ID, 'Vaše vlastní ID řádku.', "The row's id in your system.")

export const customerColumn = (): FormatColumn =>
  required('customer_id', ref('customers'), 'ID zákazníka ze souboru customers.', 'Customer id from customers.')

export const activityColumn = (): FormatColumn =>
  required('activity_id', ref('activities'), 'ID aktivity ze souboru activities.', 'Activity id from activities.')

export const currencyColumn = (): FormatColumn =>
  optional(
    'currency',
    { kind: 'currency' },
    'Měna. Pokud je vyplněná, musí to být měna centra.',
    "Currency. When filled in, it must be the centre's.",
  )
