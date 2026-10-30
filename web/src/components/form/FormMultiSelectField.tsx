import { type Control, Controller, type FieldPath, type FieldValues } from 'react-hook-form'

import { AppMultiSelect } from 'src/components/select/AppMultiSelect'

import { FieldFrame } from './FieldFrame'

import type { ReactNode } from 'react'
import type { AppSelectOption } from 'src/components/select/selectOption'

type FormMultiSelectFieldProps<T extends FieldValues, V extends string> = {
  control: Control<T>
  name: FieldPath<T>
  label: string
  options: readonly AppSelectOption<V>[]
  heading?: string
  onSurface?: boolean
  hint?: string
  placeholder?: string
  icon?: ReactNode
  checkboxes?: boolean
}

// The react-hook-form binding for a multi-select dropdown (mockup .field with .ad-sel and a multiselectable .pop).
export const FormMultiSelectField = <T extends FieldValues, V extends string>({
  control,
  name,
  label,
  options,
  heading,
  onSurface = false,
  hint,
  placeholder,
  icon,
  checkboxes,
}: FormMultiSelectFieldProps<T, V>) => (
  <Controller
    name={name}
    control={control}
    render={({ field, fieldState }) => (
      <FieldFrame label={label} error={fieldState.error?.message} hint={hint}>
        <AppMultiSelect<V>
          field
          onSurface={onSurface}
          label={label}
          sheetTitle={label}
          heading={heading}
          values={field.value as V[]}
          onChange={field.onChange}
          options={options}
          placeholder={placeholder}
          icon={icon}
          checkboxes={checkboxes}
        />
      </FieldFrame>
    )}
  />
)
