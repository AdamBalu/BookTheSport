import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useCentre } from 'src/centre/useCentre'
import { DatePickerField } from 'src/components/date/DatePickerField'
import { IDLE, runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { AutosaveFrame } from 'src/components/form/AutosaveFrame'
import { AppSelect } from 'src/components/select/AppSelect'
import { centreToday } from 'src/utils/localTime'

import { validityPatch, type ValidityValue } from './product.schema'
import { monthsOf, NO_VALIDITY, UNTIL_DATE, VALIDITY_MONTHS, validityOptions } from './products.format'
import { WholeRow } from './ProductsView.styles'

import type { ProductWrites } from './useProductWrites'
import type { ProductDto } from 'src/api/model'

const choiceOf = ({ validUntilDate, validityMonths }: ProductDto) => {
  if (validUntilDate !== null) return UNTIL_DATE
  return validityMonths === null ? NO_VALIDITY : String(validityMonths)
}

const valueOf = ({ validUntilDate, validityMonths }: ProductDto): ValidityValue =>
  validUntilDate === null
    ? { months: monthsOf(VALIDITY_MONTHS, String(validityMonths)) ?? null }
    : { date: validUntilDate }

type ValidityFieldProps = {
  product: ProductDto
  writes: ProductWrites
  // The dropdown alone takes the grid's whole row (G-V4); beside a neighbour it keeps its column (G-V2).
  wholeRow?: boolean
}

// "Platnost od koupě" (D5), and "Platí do" for a date. One value that saves as a whole: "Do data" saves nothing until a
// day is picked, and whichever field last changed it carries the status.
export const ValidityField = ({ product, writes, wholeRow = false }: ValidityFieldProps) => {
  const { t } = useTranslation()
  const { timezone } = useCentre()
  const frame = useRef<HTMLDivElement>(null)
  const [choice, setChoice] = useState(choiceOf(product))
  const [date, setDate] = useState(product.validUntilDate ?? '')
  const autosave = useFieldAutosave<ValidityValue>({
    initial: valueOf(product),
    save: (value) => writes.patch(product.id, validityPatch(value)),
    describe: writes.describe,
  })
  const onAction = () => {
    runFieldSaveAction(autosave.status, {
      retry: autosave.retry,
      fix: () => frame.current?.querySelector<HTMLElement>('[aria-haspopup]')?.focus(),
    })
  }
  const label = t('products.validity.label')
  const pick = (next: string) => {
    setChoice(next)
    if (next === NO_VALIDITY) autosave.commit({ months: null })
    else if (next !== UNTIL_DATE) autosave.commit({ months: monthsOf(VALIDITY_MONTHS, next) ?? null })
    else if (date !== '') autosave.commit({ date })
  }
  const byDate = choice === UNTIL_DATE
  const select = (
    <AutosaveFrame label={label} frameRef={frame} status={byDate ? IDLE : autosave.status} onAction={onAction}>
      <AppSelect
        field
        onSurface
        label={label}
        sheetTitle={label}
        value={choice}
        options={validityOptions(t)}
        onChange={pick}
      />
    </AutosaveFrame>
  )
  return (
    <>
      {wholeRow && !byDate ? <WholeRow>{select}</WholeRow> : select}
      {byDate && (
        <AutosaveFrame label={t('products.validity.untilLabel')} status={autosave.status} onAction={onAction}>
          <DatePickerField
            hiddenLabel
            onSurface
            label={t('products.validity.untilLabel')}
            value={date}
            minDate={centreToday(timezone)}
            timezone={timezone}
            onChange={(next) => {
              setDate(next)
              autosave.commit({ date: next })
            }}
          />
        </AutosaveFrame>
      )}
    </>
  )
}
