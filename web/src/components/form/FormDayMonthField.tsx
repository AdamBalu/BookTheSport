import { type Control, Controller, type FieldPath, type FieldValues } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { DatePickerField } from 'src/components/date/DatePickerField'
import { dateMmdd, mmddDate } from 'src/utils/localTime'

type FormDayMonthFieldProps<T extends FieldValues> = {
  control: Control<T>
  name: FieldPath<T>
  label: string
  onSurface?: boolean
  onChange?: () => void
}

// The react-hook-form binding for a yearly day (MMDD or null) in a form: the date field in its day-and-month mode.
// `onChange` follows a pick.
export const FormDayMonthField = <T extends FieldValues>({
  control,
  name,
  label,
  onSurface = false,
  onChange,
}: FormDayMonthFieldProps<T>) => {
  const { t } = useTranslation()
  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState }) => (
        <DatePickerField
          yearless
          label={label}
          value={typeof field.value === 'number' ? mmddDate(field.value) : ''}
          onChange={(date) => {
            field.onChange(dateMmdd(date))
            onChange?.()
          }}
          onSurface={onSurface}
          error={fieldState.error?.message && t(fieldState.error.message)}
        />
      )}
    />
  )
}
