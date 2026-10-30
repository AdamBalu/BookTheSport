import { type Control, Controller, type FieldPath, type FieldValues } from 'react-hook-form'

import { AppSelect } from 'src/components/select/AppSelect'

import { Field, Label } from './FormTextField.styles'

import type { AppSelectOption } from 'src/components/select/selectOption'

type FormSelectFieldProps<T extends FieldValues, V extends string> = {
  control: Control<T>
  name: FieldPath<T>
  label: string
  options: readonly AppSelectOption<V>[]
  onSurface?: boolean
}

// The react-hook-form binding for a dropdown in a form (mockup .field with .ad-sel): label above, the field-sized
// AppSelect below.
export const FormSelectField = <T extends FieldValues, V extends string>({
  control,
  name,
  label,
  options,
  onSurface = false,
}: FormSelectFieldProps<T, V>) => (
  <Controller
    name={name}
    control={control}
    render={({ field }) => (
      <Field>
        <Label as="span">{label}</Label>
        <AppSelect<V>
          field
          onSurface={onSurface}
          label={label}
          sheetTitle={label}
          value={field.value}
          onChange={(value) => {
            field.onChange(value)
          }}
          options={options}
        />
      </Field>
    )}
  />
)
