import { type Control, Controller } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { CellInput } from 'src/components/CellInput'
import { moneyInput, parseMoney } from 'src/utils/money'

import type { PriceListValues } from './priceList.schema'

type PriceCellInputProps = {
  control: Control<PriceListValues>
  row: number
  groupId: string
  label: string
  missing: boolean
  disabled: boolean
  errorId: string
}

// Mockup .ad-cell: one group's price for one band, typed in the centre currency; "—" = the default group's price.
// A default cell left empty shows the error state once a publish was asked for; an invalid price points to the
// grid's message (`errorId`). A valid price is rewritten as the list writes it on blur ("400,00" → "400"), so retyping
// the same amount is no change.
export const PriceCellInput = ({ control, row, groupId, label, missing, disabled, errorId }: PriceCellInputProps) => {
  const { t, i18n } = useTranslation()
  return (
    <Controller
      control={control}
      name={`rows.${String(row)}.cells.${groupId}` as `rows.${number}.cells.${string}`}
      render={({ field, fieldState }) => {
        // A cell of a group the row never priced is not in the form's record yet.
        const value = field.value ?? ''
        const invalid = fieldState.error !== undefined || (missing && value.trim() === '')
        return (
          <CellInput
            name={field.name}
            inputRef={field.ref}
            value={value}
            onChange={field.onChange}
            onBlur={() => {
              const minor = value.trim() === '' ? null : parseMoney(value)
              if (minor !== null && moneyInput(minor, i18n.language) !== value) {
                field.onChange(moneyInput(minor, i18n.language))
              }
              field.onBlur()
            }}
            disabled={disabled}
            placeholder={t('priceLists.grid.noPrice')}
            error={invalid}
            fullWidth
            inputProps={{
              'aria-label': label,
              'aria-invalid': invalid,
              'aria-describedby': fieldState.error ? errorId : undefined,
              inputMode: 'decimal',
              autoComplete: 'off',
            }}
          />
        )
      }}
    />
  )
}
