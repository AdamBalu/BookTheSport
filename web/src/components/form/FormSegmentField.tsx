import { type Control, Controller, type FieldPath, type FieldValues } from 'react-hook-form'

import { SegmentedControl } from 'src/components/SegmentedControl'

import { Field, Label } from './FormTextField.styles'

type FormSegmentFieldProps<T extends FieldValues, V extends string> = {
  control: Control<T>
  name: FieldPath<T>
  label: string
  options: { value: V; label: string }[]
  onSurface?: boolean
}

// The react-hook-form binding for a short fixed choice in a form (mockup .field with .seg.full).
export const FormSegmentField = <T extends FieldValues, V extends string>({
  control,
  name,
  label,
  options,
  onSurface = false,
}: FormSegmentFieldProps<T, V>) => (
  <Controller
    name={name}
    control={control}
    render={({ field }) => (
      <Field>
        <Label as="span">{label}</Label>
        <SegmentedControl<V>
          label={label}
          value={field.value}
          onChange={(value) => {
            field.onChange(value)
          }}
          options={options}
          onSurface={onSurface}
        />
      </Field>
    )}
  />
)
