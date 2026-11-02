import { type Control, Controller, type FieldPath, type FieldValues } from 'react-hook-form'

import { AppSelect } from 'src/components/select/AppSelect'

import { FieldFrame } from './FieldFrame'

import type { ReactNode } from 'react'
import type { AppSelectOption } from 'src/components/select/selectOption'

type FormSelectFieldProps<T extends FieldValues, V extends string> = {
  control: Control<T>
  name: FieldPath<T>
  label: string
  options: readonly AppSelectOption<V>[]
  onSurface?: boolean
  onChange?: (value: V) => void
  hint?: string
  placeholder?: string
  icon?: ReactNode
  uncapped?: boolean
  disabled?: boolean
}

// The react-hook-form binding for a dropdown in a form (mockup .field with .ad-sel): label above, the field-sized
// AppSelect below, the field's error or a hint under it. `onChange` follows a pick (e.g. to adjust other fields);
// `placeholder` reads while nothing is picked yet; `icon` leads the field (mockup .select-btn > .ti).
export const FormSelectField = <T extends FieldValues, V extends string>({
  control,
  name,
  label,
  options,
  onSurface = false,
  onChange,
  hint,
  placeholder,
  icon,
  uncapped,
  disabled,
}: FormSelectFieldProps<T, V>) => (
  <Controller
    name={name}
    control={control}
    render={({ field, fieldState }) => (
      <FieldFrame label={label} error={fieldState.error?.message} hint={hint}>
        <AppSelect<V>
          field
          onSurface={onSurface}
          label={label}
          sheetTitle={label}
          value={field.value}
          onChange={(value) => {
            field.onChange(value)
            onChange?.(value)
          }}
          options={options}
          placeholder={placeholder}
          icon={icon}
          uncapped={uncapped}
          disabled={disabled}
          invalid={fieldState.error !== undefined}
        />
      </FieldFrame>
    )}
  />
)
