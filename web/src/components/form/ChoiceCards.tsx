import { type Control, Controller, type FieldPath, type FieldValues } from 'react-hook-form'

import { ChoiceGroup, type ChoiceOption } from './ChoiceGroup'

type ChoiceCardsProps<T extends FieldValues> = {
  control: Control<T>
  name: FieldPath<T>
  label: string
  options: ChoiceOption[]
  raised?: boolean
  threeInRow?: boolean
  onChange?: (value: string) => void
}

// The single-choice cards bound to a react-hook-form field.
export const ChoiceCards = <T extends FieldValues>({
  control,
  name,
  label,
  options,
  raised,
  threeInRow,
  onChange,
}: ChoiceCardsProps<T>) => (
  <Controller
    name={name}
    control={control}
    render={({ field }) => (
      <ChoiceGroup
        name={field.name}
        label={label}
        options={options}
        raised={raised}
        threeInRow={threeInRow}
        value={typeof field.value === 'string' ? field.value : null}
        onChange={(value) => {
          onChange?.(value)
          field.onChange(value)
        }}
        onBlur={field.onBlur}
      />
    )}
  />
)
