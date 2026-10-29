import { useId } from 'react'
import { type Control, Controller, type FieldPath, type FieldValues } from 'react-hook-form'
import { Typography } from '@mui/material'

import { Grid2 } from 'src/components/Grid2'
import { CheckIcon } from 'src/components/icons/icons'

import { ChoiceText } from './ChoiceCards.styles'
import { Field, Label } from './FormTextField.styles'
import { Card, Check, HiddenInput } from './SelectableCard.styles'

type ChoiceOption = { value: string; title: string; caption: string }

type ChoiceCardsProps<T extends FieldValues> = {
  control: Control<T>
  name: FieldPath<T>
  label: string
  options: ChoiceOption[]
  onChange?: (value: string) => void
}

// A single choice drawn as flat selectable cards with a round check (mockup .card.flat.selectable in a dialog).
export const ChoiceCards = <T extends FieldValues>({
  control,
  name,
  label,
  options,
  onChange,
}: ChoiceCardsProps<T>) => {
  const labelId = useId()
  return (
    <Controller
      name={name}
      control={control}
      render={({ field }) => (
        <Field role="radiogroup" aria-labelledby={labelId}>
          <Label as="span" id={labelId}>
            {label}
          </Label>
          <Grid2>
            {options.map((option) => (
              <Card key={option.value} flat>
                <HiddenInput
                  type="radio"
                  name={field.name}
                  value={option.value}
                  checked={field.value === option.value}
                  onChange={() => {
                    onChange?.(option.value)
                    field.onChange(option.value)
                  }}
                  onBlur={field.onBlur}
                />
                <ChoiceText>
                  <Typography variant="subtitle1" component="span">
                    {option.title}
                  </Typography>
                  <Typography variant="caption">{option.caption}</Typography>
                </ChoiceText>
                <Check round aria-hidden>
                  <CheckIcon />
                </Check>
              </Card>
            ))}
          </Grid2>
        </Field>
      )}
    />
  )
}
