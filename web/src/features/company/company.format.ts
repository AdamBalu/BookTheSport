import type { BillingDocumentKind, CompanyDto, NumberSeriesDto } from 'src/api/model'

export const SERIES_KINDS = ['receipt', 'invoice', 'credit_note'] as const satisfies readonly BillingDocumentKind[]

// The number a series gives next, as the api prints it: the year and the number padded to the width of its {N…}.
export const nextDocumentNumber = ({ pattern, year, nextNumber }: NumberSeriesDto) =>
  pattern
    .replace('{YYYY}', String(year))
    .replace(/\{(N+)\}/, (_, width: string) => String(nextNumber).padStart(width.length, '0'))

// The two address fields of the drawing are the first line and the rest of the api's lines.
export const addressFieldsOf = ({ addressLines }: Pick<CompanyDto, 'addressLines'>) => ({
  street: addressLines[0] ?? '',
  city: addressLines.slice(1).join(', '),
})

export const missingCompanyFields = ({ legalName, ico, addressLines }: CompanyDto) => [
  ...(legalName === '' ? (['legalName'] as const) : []),
  ...(ico === null ? (['ico'] as const) : []),
  ...(addressLines.length === 0 ? (['address'] as const) : []),
]

const METHOD_GROUPS = [
  ['card', /^CARD/],
  ['googlePay', /^GOOGLEPAY/],
  ['applePay', /^APPLEPAY/],
  ['bank', /^BANK/],
] as const

// Comgate names single methods ("BANK_CZ_CS_P"); the screen reads their kinds, in the drawing's order. An id of a kind
// this list does not know stays as Comgate named it.
export const offeredMethods = (ids: readonly string[]) => {
  const groupOf = (id: string) => METHOD_GROUPS.find(([, pattern]) => pattern.test(id))?.[0]
  return {
    known: METHOD_GROUPS.map(([group]) => group).filter((group) => ids.some((id) => groupOf(id) === group)),
    other: ids.filter((id) => groupOf(id) === undefined),
  }
}
