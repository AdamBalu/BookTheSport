import { useId } from 'react'
import { type Control, Controller, type FieldPath, type FieldValues } from 'react-hook-form'
import { Typography } from '@mui/material'

import { Chips, PillChip } from 'src/components/PillChip.styles'

import { Field, Label } from './FormTextField.styles'

import type { ReactNode } from 'react'

type ChipOption<V extends string> = { value: V; label: string }

type FormChipFieldProps<T extends FieldValues, V extends string> = {
  control: Control<T>
  name: FieldPath<T>
  label: string
  options: readonly ChipOption<V>[]
  onChange?: (value: V) => void
  hint?: string
  children?: ReactNode
}

// The react-hook-form binding for one choice of a short fixed set (mockup .field with .chips of .chip.pill on a
// card or dialog): the label, the chips, an optional caption and what the field holds below them (e.g. its text).
export const FormChipField = <T extends FieldValues, V extends string>({
  control,
  name,
  label,
  options,
  onChange,
  hint,
  children,
}: FormChipFieldProps<T, V>) => {
  const id = useId()
  return (
    <Controller
      name={name}
      control={control}
      render={({ field }) => (
        <Field>
          <Label as="span" id={id}>
            {label}
          </Label>
          <Chips role="group" aria-labelledby={id}>
            {options.map((option) => (
              <PillChip
                key={option.value}
                onSurface
                aria-pressed={field.value === option.value}
                onClick={() => {
                  field.onChange(option.value)
                  onChange?.(option.value)
                }}
              >
                {option.label}
              </PillChip>
            ))}
          </Chips>
          {hint && <Typography variant="caption">{hint}</Typography>}
          {children}
        </Field>
      )}
    />
  )
}
