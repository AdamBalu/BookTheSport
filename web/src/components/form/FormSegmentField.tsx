import { type Control, Controller, type FieldPath, type FieldValues } from 'react-hook-form'
import { styled } from '@mui/material/styles'

import { SegmentedControl } from 'src/components/SegmentedControl'
import { SEGMENTED_TRACK_CLASS } from 'src/components/SegmentedControl.styles'

import { Field, Label } from './FormTextField.styles'

import type { ReactNode } from 'react'

// Mockup .field > .seg:not(.full): the segment only as wide as its choices, each with the field's 11 px inset.
const FitField = styled(Field)(({ theme }) => ({
  [`& > .${SEGMENTED_TRACK_CLASS}`]: { alignSelf: 'flex-start' },
  [`& > .${SEGMENTED_TRACK_CLASS} > *`]: { flex: '0 0 auto', padding: theme.spacing(0, 5.5) },
}))

type FormSegmentFieldProps<T extends FieldValues, V extends string> = {
  control: Control<T>
  name: FieldPath<T>
  label: string
  options: { value: V; label: string; icon?: ReactNode }[]
  onSurface?: boolean
  fit?: boolean
}

// The react-hook-form binding for a short fixed choice in a form (mockup .field with .seg.full; `fit` for a .seg
// as wide as its choices).
export const FormSegmentField = <T extends FieldValues, V extends string>({
  control,
  name,
  label,
  options,
  onSurface = false,
  fit = false,
}: FormSegmentFieldProps<T, V>) => {
  const Frame = fit ? FitField : Field
  return (
    <Controller
      name={name}
      control={control}
      render={({ field }) => (
        <Frame>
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
        </Frame>
      )}
    />
  )
}
