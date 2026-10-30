import { type Control, Controller } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { CellInput } from 'src/components/CellInput'

import type { PriceListValues } from './priceList.schema'

type PriceCellInputProps = {
  control: Control<PriceListValues>
  row: number
  groupId: string
  label: string
  missing: boolean
}

// Mockup .ad-cell: one group's price for one band, typed in the centre currency; "—" = the default group's price.
// A default cell left empty shows the error state once a publish was asked for.
export const PriceCellInput = ({ control, row, groupId, label, missing }: PriceCellInputProps) => {
  const { t } = useTranslation()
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
            onBlur={field.onBlur}
            placeholder={t('priceLists.grid.noPrice')}
            error={invalid}
            fullWidth
            inputProps={{ 'aria-label': label, 'aria-invalid': invalid, inputMode: 'decimal', autoComplete: 'off' }}
          />
        )
      }}
    />
  )
}
