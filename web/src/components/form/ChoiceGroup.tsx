import { useId } from 'react'
import { Typography } from '@mui/material'

import { Grid2 } from 'src/components/Grid2'
import { CheckIcon } from 'src/components/icons/icons'

import { ChoiceStack, ChoiceText } from './ChoiceCards.styles'
import { Field, Label } from './FormTextField.styles'
import { Card, Check, HiddenInput } from './SelectableCard.styles'

export type ChoiceOption = { value: string; title: string; caption: string }

type ChoiceGroupProps = {
  name: string
  label: string
  srOnlyLabel?: boolean
  stacked?: boolean
  options: ChoiceOption[]
  value: string | null
  onChange: (value: string) => void
  onBlur?: () => void
}

// A single choice drawn as flat selectable cards with a round check (mockup .card.flat.selectable in a dialog): two
// columns, or `stacked` under each other (mockup .stack[data-select-group="single"]).
export const ChoiceGroup = ({
  name,
  label,
  srOnlyLabel = false,
  stacked = false,
  options,
  value,
  onChange,
  onBlur,
}: ChoiceGroupProps) => {
  const labelId = useId()
  const List = stacked ? ChoiceStack : Grid2
  return (
    <Field role="radiogroup" aria-labelledby={labelId}>
      <Label as="span" id={labelId} srOnly={srOnlyLabel}>
        {label}
      </Label>
      <List>
        {options.map((option) => (
          <Card key={option.value} flat>
            <HiddenInput
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => {
                onChange(option.value)
              }}
              onBlur={onBlur}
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
      </List>
    </Field>
  )
}
