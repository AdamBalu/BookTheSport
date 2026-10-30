import { useId } from 'react'
import { Typography } from '@mui/material'

import { Grid2 } from 'src/components/Grid2'
import { CheckIcon } from 'src/components/icons/icons'

import { ChoiceStack, ChoiceText } from './ChoiceCards.styles'
import { Field, Label } from './FormTextField.styles'
import { Card, Check, HiddenInput } from './SelectableCard.styles'

import type { ReactNode } from 'react'

export type ChoiceOption = { value: string; title: string; caption: ReactNode; disabled?: boolean }

type ChoiceGroupProps = {
  name: string
  label: string
  srOnlyLabel?: boolean
  stacked?: boolean
  raised?: boolean
  options: ChoiceOption[]
  value: string | null
  onChange: (value: string) => void
  onBlur?: () => void
}

// A single choice drawn as flat selectable cards with a round check (mockup .card.flat.selectable in a dialog): two
// columns, or `stacked` under each other (mockup .stack[data-select-group="single"]); `raised` draws paper cards
// (mockup .card.tap.selectable). A disabled option is dimmed (mockup .ad-off) and cannot be chosen.
export const ChoiceGroup = ({
  name,
  label,
  srOnlyLabel = false,
  stacked = false,
  raised = false,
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
          <Card key={option.value} flat={!raised}>
            <HiddenInput
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              disabled={option.disabled}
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
